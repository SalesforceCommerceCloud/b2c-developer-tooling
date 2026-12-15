/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
import path from 'node:path';

import {CartridgeResolver, type CartridgeFileSystemHost} from '@salesforce/b2c-tooling-sdk/cartridges';
import type tsserver from 'typescript/lib/tsserverlibrary';

import {createUsageInferenceHooks} from './usage-inference';
import {MAX_JSON_BYTES, PLUGIN_NAME, SFRA_AMBIENT_MODULES} from './resolver/constants';
import type {ConfiguredCartridge, NormalizedCartridge, PluginConfig} from './resolver/constants';
import {
  discoverCartridgesOnDisk,
  orderCartridges,
  parseDeclareModuleRanges,
  readDwJsonCartridges,
} from './resolver/cartridge-discovery';
import {readHookRegistrations} from './resolver/hook-registry';
import {createPathContainment, ownerCartridge as ownerCartridgeImpl} from './resolver/module-resolution';

const TYPES_DIR = path.resolve(__dirname, '..', 'types').replace(/\\/g, '/');
// Ambient declarations for SFCC globals (`session`, `request`, `response`,
// `customer`, `empty(...)`, the `dw.*` namespace alias, etc.). The plugin
// injects this into the TS program's script file list so the `declare global`
// block takes effect in projects that don't have a jsconfig.json including it.
const GLOBAL_DTS = path.join(TYPES_DIR, 'global.d.ts').replace(/\\/g, '/');
// Ambient typings for the SFRA `modules` cartridge — types for `require('server')`
// and friends so cartridge code works under `checkJs: true` despite the dynamic
// property assignments in modules/server.js that TS can't infer.
const SFRA_SERVER_DTS = path.join(TYPES_DIR, 'sfra', 'server.d.ts').replace(/\\/g, '/');

/** True when two file lists name the same files in the same order. */
function sameFileNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name, i) => name === b[i]);
}

function init({typescript: ts}: {typescript: typeof tsserver}) {
  // tsserver calls this factory function fresh for every project that loads
  // the plugin (once per tsconfig/jsconfig root), so these variables are a
  // private closure per project, not shared state across a multi-root
  // workspace. configurePlugin() broadcasts the same config to every open
  // project, but each project's own onConfigurationChanged() call only
  // updates its own copy of these variables.
  let cartridges: NormalizedCartridge[] = [];
  let enabled = true;
  let autoDiscoverEnabled = true;
  let inferUsageEnabled = false;
  // Whether the most recent applyConfig() received an explicit cartridges list.
  // When true, we skip auto-discovery; when false, create() may auto-populate.
  let cartridgesFromHost = false;
  let extraTypeFiles: string[] = [];
  // The cache resets of every language service create() decorated.
  const usageInferenceResets = new Set<() => void>();
  // Projects created by this plugin instance, so a configuration change can
  // ask tsserver to rebuild their programs and refresh diagnostics.
  const projects = new Set<tsserver.server.Project>();

  // tsserver internally canonicalizes file paths to forward slashes regardless of
  // platform (so containingFile is "C:/proj/..." on Windows). The cartridge roots
  // we receive from the extension come from Node's path.resolve(), which returns
  // backslashes on Windows — we have to normalize to match. We also fold case on
  // case-insensitive filesystems (Windows + default macOS HFS+/APFS) so a path
  // like "C:/Proj" matches a cartridge root of "c:/proj".
  //
  // isWithinRoot is the trust boundary for every resolver below — see its
  // doc comment in resolver/module-resolution.ts for the full rationale and
  // known limitations. Cartridge-style require() resolution itself (~/, */,
  // <cartridge>/ and the SFRA `modules` cartridge) lives in the SDK's
  // CartridgeResolver; every path it returns is contained here before use.
  const caseSensitive = ts.sys.useCaseSensitiveFileNames;
  const {normalize, isWithinRoot} = createPathContainment(ts, caseSensitive);

  const setCartridges = (list: ConfiguredCartridge[]) => {
    cartridges = list.map(({name, src}) => {
      const n = normalize(src);
      const raw = src.replace(/\\/g, '/');
      return {
        name,
        root: n.endsWith('/') ? n : n + '/',
        rawRoot: raw.endsWith('/') ? raw : raw + '/',
      };
    });
  };

  const applyConfig = (config: unknown) => {
    const c = (config ?? {}) as PluginConfig;
    enabled = c.enabled !== false;
    autoDiscoverEnabled = c.autoDiscover !== false;
    inferUsageEnabled = c.inferUsage === true;
    if (c.extraTypeFiles !== undefined) {
      extraTypeFiles = Array.isArray(c.extraTypeFiles)
        ? c.extraTypeFiles
            .filter((p): p is string => typeof p === 'string' && p.length > 0)
            .map((p) => p.replace(/\\/g, '/'))
        : [];
    }

    // Only touch the cartridge list if the host explicitly provided one.
    // This lets onConfigurationChanged() update flags (enabled, autoDiscover)
    // without wiping a previously auto-discovered list.
    const cartridgesFieldPresent = c.cartridges !== undefined || c.cartridgeRoots !== undefined;
    if (!cartridgesFieldPresent) return;

    // Prefer the structured cartridges list. Fall back to legacy cartridgeRoots
    // (paths only, no name) so older extension builds keep working.
    const list = Array.isArray(c.cartridges)
      ? c.cartridges
          .filter((x): x is ConfiguredCartridge => Boolean(x?.name) && Boolean(x?.src))
          .map((x) => ({name: x.name, src: x.src}))
      : Array.isArray(c.cartridgeRoots)
        ? c.cartridgeRoots
            .filter((p): p is string => typeof p === 'string' && p.length > 0)
            .map((p) => ({name: path.basename(p), src: p}))
        : [];

    cartridgesFromHost = list.length > 0;
    setCartridges(list);
  };

  const fileExists = (p: string): boolean => {
    try {
      return ts.sys.fileExists(p);
    } catch {
      return false;
    }
  };

  const ownerCartridge = (containingFile: string): NormalizedCartridge | undefined =>
    ownerCartridgeImpl(cartridges, normalize, containingFile);

  const isCartridgeFile = (filePath: string): boolean => {
    if (!enabled || cartridges.length === 0) return false;
    return ownerCartridge(filePath) !== undefined;
  };

  const resolveDwModule = (moduleName: string): string | undefined => {
    // require('dw/catalog/Product') -> <typesDir>/dw/catalog/Product.d.ts.
    // tsserver keys its internal file map on forward-slash paths, so normalize
    // the return value here — path.join produces backslashes on Windows.
    if (moduleName.startsWith('dw/')) {
      const resolved = path.join(TYPES_DIR, moduleName + '.d.ts').replace(/\\/g, '/');
      // A crafted name like `dw/../../../etc/passwd` would otherwise join to a
      // path outside the bundled types dir. Reject anything that escapes it.
      if (!isWithinRoot(resolved, TYPES_DIR)) return undefined;
      return resolved;
    }
    return undefined;
  };

  // Fallback for hosts that don't push cartridges (plain LSP usage, e.g.
  // Neovim with typescript-language-server). Walks the project root for
  // `.project` markers and honors dw.json's `cartridges` field for ordering.
  const needsAutoDiscovery = (): boolean =>
    enabled && autoDiscoverEnabled && !cartridgesFromHost && cartridges.length === 0;
  const autoDiscoverCartridges = (projectRoot: string, log: (msg: string) => void): void => {
    if (!projectRoot) return;
    try {
      const discovered = discoverCartridgesOnDisk(ts, projectRoot, fileExists);
      const configured = readDwJsonCartridges(ts, projectRoot, fileExists);
      setCartridges(orderCartridges(discovered, configured));
      log(
        `auto-discovered ${cartridges.length} cartridge(s) from ${projectRoot}` +
          (configured ? ` (ordered by dw.json cartridges)` : ''),
      );
    } catch (e) {
      log(`auto-discovery failed: ${(e as Error).message}`);
    }
  };

  // The ambient declarations a project with cartridge files needs and its
  // file list doesn't already include (dedup by normalized path):
  //   - global.d.ts: SFCC platform globals (session, request, response,
  //     customer, empty(), the ambient `dw` namespace).
  //   - the host's extra declaration files (for example generated custom
  //     attribute types).
  //   - sfra/server.d.ts: SFRA `modules` cartridge typings (server, route,
  //     middleware, etc.) — only when a `modules` cartridge is configured.
  const missingAmbientDeclarations = (list: readonly string[]): string[] => {
    const present = new Set(list.map((f) => normalize(f)));
    const wanted = [GLOBAL_DTS, ...extraTypeFiles];
    if (cartridges.some((c) => c.name === 'modules')) wanted.push(SFRA_SERVER_DTS);
    const additions: string[] = [];
    for (const dts of wanted) {
      if (fileExists(dts) && !present.has(normalize(dts))) {
        additions.push(dts);
        present.add(normalize(dts));
      }
    }
    return additions;
  };

  // Cached map of byte ranges in types/sfra/server.d.ts to the SFRA module
  // declared by their enclosing `declare module 'X' { ... }` block. Used to
  // map go-to-definition results back to the matching modules/<X>.js file.
  let sfraDtsRanges: Array<{start: number; end: number; module: string}> | undefined;
  const sfraModuleAtOffset = (offset: number): string | undefined => {
    if (!sfraDtsRanges) {
      const content = fileExists(SFRA_SERVER_DTS) ? ts.sys.readFile(SFRA_SERVER_DTS) : undefined;
      sfraDtsRanges = content ? parseDeclareModuleRanges(content) : [];
    }
    for (const r of sfraDtsRanges) {
      if (offset >= r.start && offset <= r.end) return r.module;
    }
    return undefined;
  };

  function create(info: tsserver.server.PluginCreateInfo): tsserver.LanguageService {
    const log = (msg: string) => info.project.projectService.logger.info(`[${PLUGIN_NAME}] ${msg}`);

    applyConfig(info.config);

    if (needsAutoDiscovery()) autoDiscoverCartridges(info.project.getCurrentDirectory(), log);

    const host = info.languageServiceHost;

    // What `module.superModule` refers to at runtime: the same-subpath file
    // in the next cartridge down the cartridge path that has one. Powers the
    // usage-inference engine's handling of SFRA overlay modules. Probes
    // existence through the language-service host (not ts.sys) so it sees
    // the same filesystem view as the rest of this project.
    const hostFileExists = (p: string): boolean => {
      try {
        return host.fileExists ? host.fileExists(p) : ts.sys.fileExists(p);
      } catch {
        return false;
      }
    };
    const hostReadFile = (p: string): string | undefined => {
      try {
        return host.readFile ? host.readFile(p) : ts.sys.readFile(p);
      } catch {
        return undefined;
      }
    };
    // Prefer the language-service host's view of the filesystem for require()
    // resolution (not ts.sys): in-memory / virtualized hosts (tests, some LSP
    // setups) otherwise never see cartridge files, and `~/` / `*/` requires
    // silently stay unresolved. Auto-discovery above still uses ts.sys because
    // it walks the real project root on disk.
    const hostFsHost: CartridgeFileSystemHost = {
      fileExists: hostFileExists,
      // The resolver only reads a `modules` package's package.json (for its
      // `main`): project content, so refuse an oversized one outright.
      readFile(p) {
        const content = hostReadFile(p);
        return content !== undefined && content.length <= MAX_JSON_BYTES ? content : undefined;
      },
      getDirectories(p) {
        try {
          return host.getDirectories ? host.getDirectories(p) : ts.sys.getDirectories(p);
        } catch {
          return [];
        }
      },
      useCaseSensitiveFileNames: caseSensitive,
    };
    // Rebuilt whenever the cartridge list changes (setCartridges replaces it).
    let resolverFor: {cartridges: NormalizedCartridge[]; resolver: CartridgeResolver} | undefined;
    const cartridgeResolver = (): CartridgeResolver => {
      if (resolverFor?.cartridges !== cartridges) {
        const locations = cartridges.map((c) => ({name: c.name, src: c.rawRoot}));
        resolverFor = {cartridges, resolver: new CartridgeResolver(locations, hostFsHost)};
      }
      return resolverFor.resolver;
    };
    // Resolve a cartridge-style require (~/, */, <cartridge>/, or a bare name in
    // the SFRA `modules` cartridge). */ walks the cartridge path left to right in
    // the order the host pushed (the Cartridges panel order), as the platform
    // does at runtime. Relative specifiers are left to TypeScript, and the bare
    // names covered by the bundled SFRA ambient declarations are not redirected
    // to modules/<name>.js, so TS keeps the ambient types (it can't infer the
    // dynamic assignments in modules/server.js).
    //
    // The specifier (and a `modules` package's `main`) is project content, so a
    // `..` segment, an absolute form or a symlink could point outside the
    // cartridge: every result is contained to the cartridge it resolved in.
    const resolveCartridgeRequire = (moduleName: string, containingFile: string): string | undefined => {
      const found = cartridgeResolver().resolveRequire(moduleName, containingFile, {
        relative: false,
        modulesExclude: SFRA_AMBIENT_MODULES,
      });
      if (!found) return undefined;
      const root = cartridges.find((c) => c.name === found.cartridge)?.root;
      return root && isWithinRoot(found.path, root) ? found.path : undefined;
    };
    const resolveSuperModulePath = (containingFile: string): string | undefined => {
      const owner = ownerCartridge(containingFile);
      if (!owner) return undefined;
      // Slice from the slash-normalized-but-original-case form (not
      // normalize()'s case-folded one) so the candidate built below from
      // rawRoot doesn't get a folded-case tail spliced onto a real-case
      // root — case folding never changes string length, so `owner.root`'s
      // length is safe to reuse here.
      const rawSubpath = containingFile.replace(/\\/g, '/').slice(owner.root.length);
      for (let i = cartridges.indexOf(owner) + 1; i < cartridges.length; i++) {
        const candidate = cartridges[i].rawRoot + rawSubpath;
        // `subpath` is derived from an editor-supplied file path; contain the
        // next-cartridge-down candidate so a crafted path or an overlapping
        // cartridge root can't point it at a file outside that cartridge.
        if (hostFileExists(candidate) && isWithinRoot(candidate, cartridges[i].root)) return candidate;
      }
      return undefined;
    };

    // Which scripts the cartridges' hooks.json files register for which
    // extension points, so usage inference can follow
    // `HookMgr.callHook(extensionPoint, functionName, ...args)` into them.
    // Read through the language-service host, like require() resolution; a
    // read that throws declares nothing.
    const hookRegistrations = () =>
      readHookRegistrations(cartridges, {
        readFile: hostReadFile,
        fileExists: hostFileExists,
        isWithinRoot,
      });

    // Inject the ambient declarations into the TS program when the project
    // contains at least one cartridge file (isCartridgeFile is false while the
    // plugin is disabled or no cartridge is known). Projects that already
    // include them via a jsconfig include glob are unaffected.
    //
    // tsserver asks for this list on every language-service request (each
    // hover, completion and diagnostics pass), building a new array each time
    // from the same names while the project's files stay put. The answer is
    // kept until a name or the configuration changes, so a request costs one
    // name-by-name comparison rather than normalizing every path in the
    // project and probing the disk.
    const origGetScriptFileNames = host.getScriptFileNames.bind(host);
    const withAmbientDeclarations = (list: string[]): string[] => {
      if (!list.some((f) => isCartridgeFile(f))) return list;
      const additions = missingAmbientDeclarations(list);
      return additions.length > 0 ? [...list, ...additions] : list;
    };
    let lastFileNames:
      | {
          list: string[];
          cartridges: NormalizedCartridge[];
          extraTypeFiles: string[];
          enabled: boolean;
          result: string[];
        }
      | undefined;
    host.getScriptFileNames = () => {
      const list = origGetScriptFileNames();
      const last = lastFileNames;
      if (
        last?.cartridges === cartridges &&
        last.extraTypeFiles === extraTypeFiles &&
        last.enabled === enabled &&
        sameFileNames(last.list, list)
      ) {
        return last.result;
      }
      const result = withAmbientDeclarations(list);
      lastFileNames = {list, cartridges, extraTypeFiles, enabled, result};
      return result;
    };

    // Shared by both host resolution hooks below (the modern
    // resolveModuleNameLiterals and the legacy TS 4.x resolveModuleNames):
    // tries dw/* types, then SFCC cartridge-relative requires, then the SFRA
    // `modules` cartridge, in that priority order. Each hook only differs in
    // the shape TS expects the result wrapped in.
    const resolveOne = (
      text: string,
      containingFile: string,
    ): {resolvedFileName: string; extension: tsserver.Extension; isExternalLibraryImport: boolean} | undefined => {
      const dw = resolveDwModule(text);
      // Bundled dw/* types live on the real disk next to the plugin — ts.sys
      // (via fileExists) is the right probe there, not the project host.
      if (dw && fileExists(dw)) {
        return {resolvedFileName: dw, extension: ts.Extension.Dts, isExternalLibraryImport: true};
      }
      const local = resolveCartridgeRequire(text, containingFile);
      if (!local) return undefined;
      return {
        resolvedFileName: local,
        extension: local.endsWith('.json') ? ts.Extension.Json : ts.Extension.Js,
        isExternalLibraryImport: false,
      };
    };

    // TS derives a file's ScriptKind from its extension and falls back to TS
    // for anything it doesn't recognize, which would parse legacy .ds scripts
    // as TypeScript. Report JS so they get the same JavaScript semantics
    // (allowJs/checkJs, JSDoc types) as their .js siblings. Returning Unknown
    // for everything else lets TS fall back to its own extension mapping.
    const origGetScriptKind = host.getScriptKind?.bind(host);
    host.getScriptKind = (fileName) => {
      if (enabled && fileName.endsWith('.ds')) return ts.ScriptKind.JS;
      return origGetScriptKind ? origGetScriptKind(fileName) : ts.ScriptKind.Unknown;
    };

    const origResolveModuleNameLiterals = host.resolveModuleNameLiterals?.bind(host);
    if (origResolveModuleNameLiterals) {
      host.resolveModuleNameLiterals = (
        moduleLiterals,
        containingFile,
        redirectedReference,
        options,
        containingSourceFile,
        reusedNames,
      ) => {
        const original = origResolveModuleNameLiterals(
          moduleLiterals,
          containingFile,
          redirectedReference,
          options,
          containingSourceFile,
          reusedNames,
        );
        if (!isCartridgeFile(containingFile)) return original;
        return original.map((res, i) => {
          if (res.resolvedModule) return res;
          const resolved = resolveOne(moduleLiterals[i].text, containingFile);
          if (!resolved) return res;
          return {
            resolvedModule: {...resolved, packageId: undefined},
          } satisfies tsserver.ResolvedModuleWithFailedLookupLocations;
        });
      };
    }

    // Legacy TS 4.x path
    const origResolveModuleNames = host.resolveModuleNames?.bind(host);
    if (origResolveModuleNames) {
      host.resolveModuleNames = (
        moduleNames,
        containingFile,
        reusedNames,
        redirectedReference,
        options,
        containingSourceFile,
      ) => {
        const original = origResolveModuleNames(
          moduleNames,
          containingFile,
          reusedNames,
          redirectedReference,
          options,
          containingSourceFile,
        );
        if (!isCartridgeFile(containingFile)) return original;
        return original.map((res, i) => {
          if (res) return res;
          const resolved = resolveOne(moduleNames[i], containingFile);
          return resolved ? (resolved as tsserver.ResolvedModuleFull) : res;
        });
      };
    }

    // Wrap the language service so go-to-definition results that land inside
    // our injected types/sfra/server.d.ts redirect to the real implementation
    // in the user's `modules` cartridge. Without this, following go-to-def on
    // `require('server')` (or a Server.use call) would dump the user into
    // bundled type declarations instead of their actual source.
    const proxy = Object.create(null) as tsserver.LanguageService;
    for (const k of Object.keys(info.languageService) as Array<keyof tsserver.LanguageService>) {
      const fn = info.languageService[k];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (proxy as any)[k] = (...args: unknown[]) =>
        (fn as (...a: unknown[]) => unknown).apply(info.languageService, args);
    }

    const remapDefinition = <T extends {fileName: string; textSpan: {start: number; length: number}}>(def: T): T => {
      if (cartridges.length === 0) return def;
      if (normalize(def.fileName) !== normalize(SFRA_SERVER_DTS)) return def;
      const modulesCart = cartridges.find((c) => c.name === 'modules');
      if (!modulesCart) return def;
      const moduleName = sfraModuleAtOffset(def.textSpan.start);
      if (!moduleName) return def;
      const candidates = [modulesCart.rawRoot + moduleName + '.js', modulesCart.rawRoot + moduleName + '/index.js'];
      for (const candidate of candidates) {
        if (fileExists(candidate)) {
          return {...def, fileName: candidate, textSpan: {start: 0, length: 0}};
        }
      }
      return def;
    };

    proxy.getDefinitionAtPosition = (fileName, position) => {
      const result = info.languageService.getDefinitionAtPosition(fileName, position);
      return result?.map(remapDefinition);
    };
    proxy.getDefinitionAndBoundSpan = (fileName, position) => {
      const result = info.languageService.getDefinitionAndBoundSpan(fileName, position);
      if (!result?.definitions) return result;
      return {...result, definitions: result.definitions.map(remapDefinition)};
    };
    proxy.getTypeDefinitionAtPosition = (fileName, position) => {
      const result = info.languageService.getTypeDefinitionAtPosition(fileName, position);
      return result?.map(remapDefinition);
    };
    proxy.getImplementationAtPosition = (fileName, position) => {
      const result = info.languageService.getImplementationAtPosition(fileName, position);
      return result?.map(remapDefinition);
    };

    // Usage-based inference (opt-in, `inferUsage`): when hover or member
    // completion hits a value the checker has given up on (typically a
    // parameter of an undocumented helper), add what call sites and the
    // value's own usage say about it. See inference/editor-hooks.
    const usageInference = createUsageInferenceHooks({
      ts,
      languageService: info.languageService,
      resolveSuperModulePath,
      hookRegistrations,
      // The project's own token: tsserver flags it when the editor cancels
      // the request this hover or completion belongs to.
      isCancellationRequested: () => host.getCancellationToken?.().isCancellationRequested() ?? false,
      log,
    });
    usageInferenceResets.add(usageInference.reset);
    const inferenceActive = (fileName: string) => inferUsageEnabled && isCartridgeFile(fileName);

    proxy.getQuickInfoAtPosition = (fileName, position, maximumLength) => {
      const original = info.languageService.getQuickInfoAtPosition(fileName, position, maximumLength);
      return inferenceActive(fileName) ? usageInference.decorateQuickInfo(fileName, position, original) : original;
    };
    proxy.getCompletionsAtPosition = (fileName, position, options, formattingSettings) => {
      const original = info.languageService.getCompletionsAtPosition(fileName, position, options, formattingSettings);
      return inferenceActive(fileName) ? usageInference.decorateCompletions(fileName, position, original) : original;
    };

    projects.add(info.project);
    log(
      `plugin initialized (cartridges=${cartridges.length}, extraTypeFiles=${extraTypeFiles.length}, enabled=${enabled})`,
    );
    return proxy;
  }

  function onConfigurationChanged(config: unknown) {
    applyConfig(config);
    // A new configuration can change what inference sees (cartridge order
    // decides `module.superModule`), so drop every cached hover and list.
    for (const reset of usageInferenceResets) reset();
    // The script file list is computed when a program is built; mark projects
    // dirty so added or removed type files take effect without a restart.
    for (const project of projects) {
      try {
        if (project.isClosed()) {
          projects.delete(project);
          continue;
        }
        (project as unknown as {markAsDirty?: () => void}).markAsDirty?.();
        project.refreshDiagnostics();
      } catch {
        // best-effort
      }
    }
  }

  return {create, onConfigurationChanged};
}

export = init;
