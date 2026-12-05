"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/index.ts
var import_node_path5 = __toESM(require("node:path"));

// ../b2c-tooling-sdk/src/cartridges/host.ts
function toForwardSlashes(p) {
  return p.replace(/\\/g, "/");
}

// ../b2c-tooling-sdk/src/cartridges/order.ts
var BASE_CARTRIDGE_RANK = Object.freeze({
  app_storefront_base: 1,
  modules: 2
});

// ../b2c-tooling-sdk/src/cartridges/resolver.ts
var import_node_path = __toESM(require("node:path"), 1);
var CARTRIDGE_MODULE_EXTENSIONS = Object.freeze([
  ".js",
  ".json",
  ".ds",
  "/index.js",
  "/index.ds"
]);
var SCRIPT_EXTENSIONS = [".js", ".ds"];
var EXPLICIT_EXTENSION = /\.(js|json|ds)$/;
var CartridgeResolver = class {
  /**
   * @param cartridges - Cartridges in cartridge path order (leftmost, highest priority, first).
   * @param host - Filesystem access.
   */
  constructor(cartridges, host) {
    this.host = host;
    this.entries = cartridges.map((location, index) => {
      const raw = withTrailingSlash(toForwardSlashes(location.src));
      return { index, location, name: location.name, root: this.normalize(raw), srcRoot: raw };
    });
  }
  entries;
  /** The cartridges this resolver was created with, in cartridge path order. */
  get cartridges() {
    return this.entries.map((e) => e.location);
  }
  /** Returns the cartridge with the given name, if it is on the path. */
  getCartridge(name) {
    return this.entries.find((e) => e.name === name)?.location;
  }
  /** Returns true when `filePath` is inside one of the cartridges. */
  isCartridgeFile(filePath) {
    return this.ownerEntry(filePath) !== void 0;
  }
  /** Returns the cartridge that contains `filePath`, if any. */
  ownerOf(filePath) {
    return this.ownerEntry(filePath)?.location;
  }
  /**
   * Returns `filePath` relative to the root of its owning cartridge (forward
   * slashes, original case), for example `cartridge/controllers/Cart.js`.
   */
  relativePath(filePath) {
    const owner = this.ownerEntry(filePath);
    if (!owner) return void 0;
    return toForwardSlashes(filePath).slice(owner.srcRoot.length);
  }
  /**
   * Resolves a `require()` specifier from `fromFile` to a file.
   *
   * Returns undefined for Script API modules (`dw/...`) and for specifiers
   * that don't resolve to a file in any cartridge.
   */
  resolveRequire(specifier, fromFile, options = {}) {
    if (!specifier || specifier.startsWith("dw/")) return void 0;
    if (specifier.startsWith("./") || specifier.startsWith("../")) {
      if (options.relative === false) return void 0;
      return this.resolveRelative(specifier, fromFile);
    }
    if (specifier.startsWith("~/")) {
      const owner = this.ownerEntry(fromFile);
      if (!owner) return void 0;
      return this.probe([owner], specifier.slice(2), "current-cartridge");
    }
    if (specifier.startsWith("*/")) {
      return this.probe(this.entries, specifier.slice(2), "cartridge-path");
    }
    if (specifier.startsWith("/")) return void 0;
    const slash = specifier.indexOf("/");
    if (slash > 0) {
      const named = this.entries.find((e) => e.name === specifier.slice(0, slash));
      if (named) return this.probe([named], specifier.slice(slash + 1), "named-cartridge");
    }
    if (options.modules === false || options.modulesExclude?.has(specifier)) return void 0;
    return this.resolveModules(specifier);
  }
  /**
   * Resolves `module.superModule` for `fromFile`: the module with the same
   * cartridge-relative path in the next cartridge to the right on the path.
   */
  resolveSuperModule(fromFile) {
    const owner = this.ownerEntry(fromFile);
    if (!owner) return void 0;
    const relative = toForwardSlashes(fromFile).slice(owner.srcRoot.length);
    const base = relative.replace(/\.(js|ds)$/, "");
    for (const entry of this.entries.slice(owner.index + 1)) {
      for (const ext of SCRIPT_EXTENSIONS) {
        const candidate = entry.srcRoot + base + ext;
        if (this.host.fileExists(candidate)) {
          return { path: candidate, cartridge: entry.name, kind: "super-module" };
        }
      }
    }
    return void 0;
  }
  normalize(p) {
    const slashed = toForwardSlashes(p);
    return this.host.useCaseSensitiveFileNames ? slashed : slashed.toLowerCase();
  }
  ownerEntry(filePath) {
    const f = this.normalize(filePath);
    let best;
    for (const e of this.entries) {
      if (f.startsWith(e.root) && (!best || e.root.length > best.root.length)) best = e;
    }
    return best;
  }
  probe(order, subpath, kind) {
    if (!subpath) return void 0;
    for (const entry of order) {
      const found = this.probeFile(entry.srcRoot + subpath);
      if (found) return { path: found, cartridge: entry.name, kind };
    }
    return void 0;
  }
  probeFile(base) {
    if (EXPLICIT_EXTENSION.test(base) && this.host.fileExists(base)) return base;
    for (const ext of CARTRIDGE_MODULE_EXTENSIONS) {
      const candidate = base + ext;
      if (this.host.fileExists(candidate)) return candidate;
    }
    return void 0;
  }
  resolveModules(specifier) {
    const modules = this.entries.find((e) => e.name === "modules");
    if (!modules) return void 0;
    const base = modules.srcRoot + specifier;
    const found = this.probeFile(base);
    if (found) return { path: found, cartridge: modules.name, kind: "modules" };
    const pkg = this.host.readFile(base + "/package.json");
    if (!pkg) return void 0;
    try {
      const main = JSON.parse(pkg).main;
      if (typeof main === "string" && main.length > 0) {
        const resolved = toForwardSlashes(base + "/" + main.replace(/^\.\//, ""));
        if (this.host.fileExists(resolved)) return { path: resolved, cartridge: modules.name, kind: "modules" };
      }
    } catch {
    }
    return void 0;
  }
  resolveRelative(specifier, fromFile) {
    const base = toForwardSlashes(import_node_path.default.posix.join(import_node_path.default.posix.dirname(toForwardSlashes(fromFile)), specifier));
    const found = this.probeFile(base);
    if (!found) return void 0;
    return { path: found, cartridge: this.ownerEntry(found)?.name, kind: "relative" };
  }
};
function withTrailingSlash(p) {
  return p.endsWith("/") ? p : p + "/";
}

// src/inference/constants.ts
var MAX_INFERENCE_DEPTH = 3;
var MAX_USAGE_FORWARDING_HOPS = 3;
var MAX_REFERENCE_HOPS = 4;
var MAX_REFERENCES_PER_REQUEST = 200;
var MAX_REFERENCES_PER_CALL = 50;
var MAX_CHAIN_HOPS = 10;
var MAX_SUPERMODULE_HOPS = 8;
var MAX_SEARCHES_PER_REQUEST = 12;
var MAX_DISPLAY_CACHE_ENTRIES = 512;
var INFERRED_COMPLETION_SOURCE = "@salesforce/b2c-script-types/inferred-usage";
var MIN_USAGE_SIGNATURE_MEMBERS = 2;
var MAX_UNION_TYPES = 3;
var UNINFORMATIVE_ANCESTORS = /* @__PURE__ */ new Set(["Object", "ExtensibleObject", "PersistentObject"]);
var WEAK_USAGE_MEMBERS = /* @__PURE__ */ new Set(["custom", "UUID", "toString", "valueOf"]);
var GLOBAL_OBJECT_CLASSES = /* @__PURE__ */ new Set(["Module", "arguments"]);
var BUILTIN_VALUE_TYPES = [
  "String",
  "Number",
  "Boolean",
  "Array",
  "Function",
  "Date",
  "RegExp"
];
var ELEMENT_FIRST_CALLBACK_CALLEES = /* @__PURE__ */ new Set([
  "forEach",
  "map",
  "filter",
  "every",
  "some",
  // SFRA `collections.find(coll, function (item) {...})` — same element-first
  // shape; used heavily for address-book and line-item lookups.
  "find",
  // Stock SFRA `collections.first` takes only the collection, but several
  // storefronts (and common calculate.js ports) call it with a predicate
  // the same shape as `find`. Treat that second-arg callback as element-first
  // when present so the predicate parameter still gets a type.
  "first"
]);

// src/inference/ast-helpers.ts
function getNodeAtPosition(sourceFile, ts, pos) {
  let result;
  const visit = (node) => {
    if (pos >= node.getEnd()) return void 0;
    if (pos < node.getStart(sourceFile)) return true;
    result = node;
    ts.forEachChild(node, visit);
    return true;
  };
  visit(sourceFile);
  return result;
}
function spellingFilter(scope, names) {
  const { text } = scope.getSourceFile();
  const offsets = [];
  for (const spelling of /* @__PURE__ */ new Set([...names, "\\u"])) {
    let at = text.indexOf(spelling, scope.pos);
    for (; at >= 0 && at < scope.end; at = text.indexOf(spelling, at + spelling.length)) offsets.push(at);
  }
  offsets.sort((a, b) => a - b);
  return (node) => {
    const next = firstAtOrAfter(offsets, node.pos);
    return next < offsets.length && offsets[next] < node.end;
  };
}
function firstAtOrAfter(offsets, pos) {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const middle = low + high >>> 1;
    if (offsets[middle] < pos) low = middle + 1;
    else high = middle;
  }
  return low;
}
function propertyAccessNamedBy(node, ts) {
  const { parent } = node;
  return parent && ts.isPropertyAccessExpression(parent) && parent.name === node ? parent : void 0;
}
function memberCompletionAccess(sourceFile, ts, position) {
  const node = getNodeAtPosition(sourceFile, ts, Math.max(position - 1, 0));
  if (!node) return void 0;
  if (ts.isPropertyAccessExpression(node)) return position >= node.name.pos ? node : void 0;
  return propertyAccessNamedBy(node, ts);
}
function isWeakTypeNode(typeNode, ts) {
  const node = unwrapTypeNode(typeNode, ts);
  if (ts.isUnionTypeNode(node)) {
    const present = node.types.filter((member) => !isNullishTypeNode(member, ts));
    return present.length > 0 && present.every((member) => isWeakTypeNode(member, ts));
  }
  if (ts.isArrayTypeNode(node)) return isWeakTypeNode(node.elementType, ts);
  if (isArrayReference(node, ts)) return node.typeArguments?.every((element) => isWeakTypeNode(element, ts)) ?? true;
  return isPlaceholderTypeNode(node, ts);
}
function isPlaceholderTypeNode(node, ts) {
  if (node.kind === ts.SyntaxKind.JSDocAllType) return true;
  if (ts.isTypeLiteralNode(node) && node.members.length === 0) return true;
  if (node.kind === ts.SyntaxKind.ObjectKeyword) return true;
  const lower = typeReferenceName(node, ts)?.toLowerCase();
  return lower === "object" || lower === "obj";
}
function unwrapTypeNode(typeNode, ts) {
  let node = typeNode;
  while (ts.isParenthesizedTypeNode(node) || ts.isJSDocNullableType(node) || ts.isJSDocNonNullableType(node) || ts.isJSDocOptionalType(node)) {
    node = node.type;
  }
  return node;
}
function isArrayReference(node, ts) {
  return ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text === "Array";
}
function isNullishTypeNode(node, ts) {
  if (node.kind === ts.SyntaxKind.UndefinedKeyword) return true;
  return ts.isLiteralTypeNode(node) && node.literal.kind === ts.SyntaxKind.NullKeyword;
}
function typeReferenceName(node, ts) {
  if (ts.isTypeReferenceNode(node)) return node.typeName.getText();
  return ts.isExpressionWithTypeArguments(node) && ts.isIdentifier(node.expression) ? node.expression.text : void 0;
}
function isStrongTypeNode(typeNode, ts) {
  return typeNode !== void 0 && !isWeakTypeNode(typeNode, ts);
}
function hasExplicitParameterType(param, ts) {
  return isStrongTypeNode(param.type, ts) || isStrongTypeNode(ts.getJSDocType(param), ts);
}
function hasExplicitReturnType(fn, ts) {
  return isStrongTypeNode(fn.type, ts) || isStrongTypeNode(ts.getJSDocReturnType(fn), ts);
}
function hasExplicitVariableType(decl, ts) {
  return isStrongTypeNode(decl.type, ts) || isStrongTypeNode(ts.getJSDocType(decl), ts);
}
function memberAssignmentOf(stmt, ts) {
  const binary = ts.isExpressionStatement(stmt) ? stmt.expression : void 0;
  if (!binary || !ts.isBinaryExpression(binary) || binary.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
    return void 0;
  }
  return ts.isPropertyAccessExpression(binary.left) ? { binary, target: binary.left } : void 0;
}
function isExportsObject(expr, ts) {
  return isModuleExports(expr, ts) || ts.isIdentifier(expr) && expr.text === "exports";
}
function isModuleExports(expr, ts) {
  return ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression) && expr.expression.text === "module" && expr.name.text === "exports";
}
function exportsObjectWrittenBy(stmt, ts) {
  const target = memberAssignmentOf(stmt, ts)?.target;
  if (!target) return void 0;
  if (isExportsObject(target.expression, ts)) return target.expression;
  return isModuleExports(target, ts) ? target : void 0;
}
function invocationOf(call, ts) {
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee)) return { callee, args: call.arguments };
  if (callee.name.text === "call") return { callee: callee.expression, args: call.arguments.slice(1) };
  return callee.name.text === "apply" ? { callee: callee.expression, args: [] } : void 0;
}
function isRightOfAnd(node, ts) {
  const parent = node.parent;
  return ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && parent.right === node;
}
function isAlternativeOperator(operator, ts) {
  return operator === ts.SyntaxKind.BarBarToken || operator === ts.SyntaxKind.QuestionQuestionToken;
}
function isTestedOrAlternative(expr, ts) {
  let value = expr;
  while (ts.isParenthesizedExpression(value.parent) || isRightOfAnd(value, ts)) value = value.parent;
  const parent = value.parent;
  if (ts.isBinaryExpression(parent)) {
    const operator = parent.operatorToken.kind;
    return isAlternativeOperator(operator, ts) || operator === ts.SyntaxKind.AmpersandAmpersandToken && parent.left === value;
  }
  if (ts.isPrefixUnaryExpression(parent)) return parent.operator === ts.SyntaxKind.ExclamationToken;
  if (ts.isConditionalExpression(parent)) return parent.condition === value;
  const tests = ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent);
  return ts.isTypeOfExpression(parent) || tests && parent.expression === value;
}
function collectReturnExpressions(fn, ts) {
  if (ts.isArrowFunction(fn) && fn.body && !ts.isBlock(fn.body)) {
    return [fn.body];
  }
  const body = fn.body;
  const out = [];
  if (!body) return out;
  const visit = (n) => {
    if (ts.isFunctionLike(n) && n !== fn) return;
    if (ts.isReturnStatement(n) && n.expression) {
      out.push(n.expression);
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(body);
  return out;
}

// src/inference/this-properties.ts
function isThisMemberStore(ts, node) {
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left) && node.left.expression.kind === ts.SyntaxKind.ThisKeyword;
}
function hasOwnThis(ts, node) {
  return ts.isFunctionLike(node) && !ts.isArrowFunction(node) || ts.isClassLike(node);
}
function thisMembersStoring(ctx, param) {
  const { ts, checker } = ctx;
  const members = /* @__PURE__ */ new Set();
  const body = param.parent.body;
  const paramSymbol = ts.isIdentifier(param.name) ? checker.getSymbolAtLocation(param.name) : void 0;
  if (!body || !paramSymbol) return members;
  const spellsParam = spellingFilter(body, [paramSymbol.name]);
  const visit = (node) => {
    if (!spellsParam(node)) return;
    const stores = isThisMemberStore(ts, node) && checker.getSymbolAtLocation(node.right) === paramSymbol;
    const member = stores ? checker.getSymbolAtLocation(node.left.name) : void 0;
    if (member) members.add(member);
    if (!hasOwnThis(ts, node)) ts.forEachChild(node, visit);
  };
  ts.forEachChild(body, visit);
  return members;
}
function isObjectDefineProperty(ts, callee) {
  return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "Object" && callee.name.text === "defineProperty";
}
function memberDefinedOnThisBy(ts, node) {
  if (!ts.isCallExpression(node) || !isObjectDefineProperty(ts, node.expression)) return void 0;
  const [target, key] = node.arguments;
  if (target?.kind !== ts.SyntaxKind.ThisKeyword || !key || !ts.isStringLiteralLike(key)) return void 0;
  return key.text;
}
function constructorBody(ts, declaration) {
  const constructor = ts.isVariableDeclaration(declaration) ? declaration.initializer : declaration;
  if (constructor && (ts.isFunctionDeclaration(constructor) || ts.isFunctionExpression(constructor))) {
    return constructor.body;
  }
  return ts.isClassLike(declaration) ? declaration.members.find(ts.isConstructorDeclaration)?.body : void 0;
}
var membersDefinedByDeclaration = /* @__PURE__ */ new WeakMap();
function membersDefinedIn(ts, declaration) {
  const cached = membersDefinedByDeclaration.get(declaration);
  if (cached) return cached;
  const members = /* @__PURE__ */ new Set();
  const visit = (node) => {
    const member = memberDefinedOnThisBy(ts, node);
    if (member !== void 0) members.add(member);
    if (!hasOwnThis(ts, node)) ts.forEachChild(node, visit);
  };
  const body = constructorBody(ts, declaration);
  if (body) ts.forEachChild(body, visit);
  membersDefinedByDeclaration.set(declaration, members);
  return members;
}
function isMemberDefinedOnThis(ts, type, name) {
  const declarations = type.getSymbol()?.declarations ?? [];
  return declarations.some((declaration) => membersDefinedIn(ts, declaration).has(name));
}
function isStoredMemberRead(ctx, members, node) {
  const { ts, checker } = ctx;
  if (members.size === 0 || !ts.isPropertyAccessExpression(node)) return false;
  const store = node.parent;
  const written = isThisMemberStore(ts, store) && store.left === node;
  if (node.expression.kind !== ts.SyntaxKind.ThisKeyword || written) return false;
  const member = checker.getSymbolAtLocation(node.name);
  return member !== void 0 && members.has(member);
}

// src/inference/type-helpers.ts
function isAnyType(ts, type) {
  return (type.flags & ts.TypeFlags.Any) !== 0;
}
function isCallable(type) {
  return type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0;
}
function isOpenForUsageInference(ts, type) {
  if (isAnyType(ts, type)) return true;
  if (type.flags & ts.TypeFlags.NonPrimitive) return true;
  const symbol = type.getSymbol();
  if (symbol?.getName() === "__type" && type.getProperties().length === 0 && !isCallable(type)) return true;
  return symbol?.getName() === "Object" && (type.flags & ts.TypeFlags.Object) !== 0;
}
function uninformativeFlags(ts) {
  return ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never | ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.TypeParameter;
}
function isEmptyObjectType(ts, checker, type) {
  return (type.flags & ts.TypeFlags.Object) !== 0 && checker.getPropertiesOfType(type).length === 0 && type.getCallSignatures().length === 0 && type.getConstructSignatures().length === 0 && checker.getIndexInfosOfType(type).length === 0;
}
function isInformativeType(ts, checker, type) {
  if (type.flags & uninformativeFlags(ts)) return false;
  if (isOpenForUsageInference(ts, type) || isEmptyObjectType(ts, checker, type)) return false;
  if (!checker.isArrayType(type)) return true;
  const [element] = checker.getTypeArguments(type);
  return element !== void 0 && isInformativeType(ts, checker, element);
}
function informativeParts(ctx, type) {
  const { ts, checker } = ctx;
  const parts = type.isUnion() ? type.types : [type];
  return parts.map((part) => checker.getBaseTypeOfLiteralType(part)).filter((part) => isInformativeType(ts, checker, part));
}
function hasOnlyDefaultTypeArguments(ts, checker, type) {
  if (!(type.flags & ts.TypeFlags.Object)) return true;
  if (!(type.objectFlags & ts.ObjectFlags.Reference)) return true;
  const reference = type;
  const parameters = reference.target.typeParameters ?? [];
  return checker.getTypeArguments(reference).every((argument, index) => {
    if (argument.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.Any)) return true;
    const parameter = parameters[index];
    return parameter !== void 0 && checker.getDefaultFromTypeParameter(parameter) === argument;
  });
}
function classDisplayName(checker, symbol) {
  return checker.getFullyQualifiedName(symbol).replace(/^global\./, "").replace(/^"[^"]*"\./, "");
}
function isDisplayedAsUnion(ts, type) {
  const collapsed = ts.TypeFlags.BooleanLiteral | ts.TypeFlags.EnumLiteral;
  return type.isUnion() && !type.types.some((member) => member.flags & collapsed);
}
function arrayDisplayString(ts, checker, array) {
  const [element] = checker.getTypeArguments(array);
  if (!element) return "any[]";
  const display = computeTypeDisplayString(ts, checker, element);
  return element.isUnion() && !(element.flags & ts.TypeFlags.Boolean) ? `(${display})[]` : `${display}[]`;
}
function computeTypeDisplayString(ts, checker, type) {
  if (isDisplayedAsUnion(ts, type)) {
    return type.types.map((member) => computeTypeDisplayString(ts, checker, member)).join(" | ");
  }
  if (checker.isArrayType(type)) return arrayDisplayString(ts, checker, type);
  const symbol = type.getSymbol();
  const isClassOrInterface = symbol !== void 0 && (symbol.flags & (ts.SymbolFlags.Class | ts.SymbolFlags.Interface)) !== 0;
  if (!isClassOrInterface) return checker.typeToString(type);
  if (hasOnlyDefaultTypeArguments(ts, checker, type)) return classDisplayName(checker, symbol);
  const typeArguments = checker.getTypeArguments(type).map((argument) => computeTypeDisplayString(ts, checker, argument));
  return `${classDisplayName(checker, symbol)}<${typeArguments.join(", ")}>`;
}
function typeDisplayString(ctx, type) {
  const cached = ctx.typeDisplayStrings.get(type);
  if (cached !== void 0) return cached;
  const display = computeTypeDisplayString(ctx.ts, ctx.checker, type);
  ctx.typeDisplayStrings.set(type, display);
  return display;
}
function dedupeTypes(ctx, types) {
  const seen = /* @__PURE__ */ new Set();
  return types.filter((type) => {
    const key = typeDisplayString(ctx, type);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function dedupeKnownTypes(ctx, types) {
  return dedupeTypes(
    ctx,
    types.filter((type) => !isAnyType(ctx.ts, type))
  );
}
function getNonNullableApparentType(checker, type) {
  return checker.getApparentType(checker.getNonNullableType(type));
}
function getMemberOfType(checker, type, name) {
  return checker.getPropertyOfType(getNonNullableApparentType(checker, type), name);
}
function hasMember(ctx, type, name) {
  return getMemberOfType(ctx.checker, type, name) !== void 0 || isMemberDefinedOnThis(ctx.ts, type, name);
}
function hasAllMembers(ctx, type, memberNames) {
  for (const name of memberNames) {
    if (!hasMember(ctx, type, name)) return false;
  }
  return true;
}
function collectionElementType(ctx, type, location) {
  const { ts, checker } = ctx;
  const firstCallReturn = (t, memberName) => {
    const sym = getMemberOfType(checker, t, memberName);
    if (!sym) return void 0;
    const [signature] = checker.getTypeOfSymbolAtLocation(sym, location).getCallSignatures();
    return signature && checker.getReturnTypeOfSignature(signature);
  };
  const iteratorType = firstCallReturn(type, "iterator") ?? type;
  const element = firstCallReturn(iteratorType, "next");
  if (!element || isAnyType(ts, element)) return void 0;
  if (element.flags & (ts.TypeFlags.Void | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) return void 0;
  return element;
}
function elementTypeOf(ctx, type, location) {
  const { checker } = ctx;
  if (checker.isArrayType(type)) return checker.getTypeArguments(type)[0];
  return collectionElementType(ctx, type, location);
}
function arrayTypeOf(ctx, elements) {
  const factories = ctx.checker;
  if (typeof factories.createArrayType !== "function") return void 0;
  if (elements.length === 1) return factories.createArrayType(elements[0]);
  if (elements.length === 0 || typeof factories.getUnionType !== "function") return void 0;
  return factories.createArrayType(factories.getUnionType([...elements]));
}
function describeTypes(ctx, types) {
  return [...new Set(types.map((type) => typeDisplayString(ctx, type)))].join(" | ");
}
function inferredCompletionEntry(ts, name, isMethod) {
  return {
    name,
    kind: isMethod ? ts.ScriptElementKind.memberFunctionElement : ts.ScriptElementKind.memberVariableElement,
    kindModifiers: "",
    sortText: "11",
    source: INFERRED_COMPLETION_SOURCE
  };
}
function typesToCompletionEntries(ts, checker, types) {
  const seen = /* @__PURE__ */ new Set();
  const entries = [];
  for (const type of types) {
    for (const sym of checker.getPropertiesOfType(getNonNullableApparentType(checker, type))) {
      const name = sym.getName();
      if (seen.has(name)) continue;
      seen.add(name);
      entries.push(inferredCompletionEntry(ts, name, (sym.flags & ts.SymbolFlags.Method) !== 0));
    }
  }
  return entries;
}

// src/inference/signatures.ts
function resolveCalleeDeclaration(ctx, call) {
  const { checker, ts } = ctx;
  const sym = checker.getSymbolAtLocation(call.expression);
  const decl = sym?.valueDeclaration ?? sym?.declarations?.[0];
  if (decl && ts.isFunctionLike(decl)) return decl;
  const signatures = calleeSignatures(ctx, call);
  const sigDecl = (signatures.length > 1 ? checker.getResolvedSignature(call) : signatures[0])?.declaration;
  return sigDecl && ts.isFunctionLike(sigDecl) ? sigDecl : void 0;
}
function calleeSignatures(ctx, call) {
  const callee = ctx.checker.getTypeAtLocation(call.expression);
  const construct = ctx.ts.isNewExpression(call) ? callee.getConstructSignatures() : [];
  return construct.length > 0 ? construct : callee.getCallSignatures();
}
function functionOf(ctx, value) {
  const { ts, checker } = ctx;
  if (ts.isFunctionExpression(value) || ts.isArrowFunction(value)) return value;
  const declaration = ts.isIdentifier(value) ? checker.getSymbolAtLocation(value)?.valueDeclaration : void 0;
  return declaration && ts.isFunctionLike(declaration) ? declaration : void 0;
}
function isElementFirstCallbackCall(ctx, call) {
  const { ts } = ctx;
  const callee = ts.isPropertyAccessExpression(call.expression) ? call.expression.name : call.expression;
  return ts.isIdentifier(callee) && ELEMENT_FIRST_CALLBACK_CALLEES.has(callee.text);
}
function acceptsArgumentCount(ctx, signature, count) {
  const { ts, checker } = ctx;
  const declaration = signature.getDeclaration();
  if (!declaration) return true;
  const parameters = declaration.parameters;
  const required = parameters.filter((parameter) => !checker.isOptionalParameter(parameter)).length;
  return count >= required && (count <= parameters.length || ts.hasRestParameter(declaration));
}
function argumentTypeAt(ctx, signature, argIndex, location) {
  const { ts, checker } = ctx;
  const parameters = signature.getParameters();
  const last = parameters[parameters.length - 1];
  const rest = last?.valueDeclaration && ts.isParameter(last.valueDeclaration) && ts.isRestParameter(last.valueDeclaration);
  if (argIndex < parameters.length - (rest ? 1 : 0)) {
    return checker.getTypeOfSymbolAtLocation(parameters[argIndex], location);
  }
  return rest ? checker.getIndexTypeOfType(checker.getTypeOfSymbolAtLocation(last, location), ts.IndexKind.Number) : void 0;
}
function callbackParameterType(ctx, signature, call, argIndex, paramIndex) {
  const { checker } = ctx;
  const callbackType = argumentTypeAt(ctx, signature, argIndex, call);
  const callbackParameter = callbackType && checker.getNonNullableType(callbackType).getCallSignatures()[0]?.getParameters()[paramIndex];
  return callbackParameter && checker.getTypeOfSymbolAtLocation(callbackParameter, call);
}
function callbackParameterTypes(ctx, methodTypes, call, argIndex, paramIndex) {
  return methodTypes.flatMap((methodType) => {
    const overloads = methodType.getCallSignatures().filter((signature) => acceptsArgumentCount(ctx, signature, call.arguments.length));
    const [first, ...rest] = overloads.map(
      (signature) => callbackParameterType(ctx, signature, call, argIndex, paramIndex)
    );
    const key = first && typeDisplayString(ctx, first);
    return first && rest.every((type) => type && typeDisplayString(ctx, type) === key) ? [first] : [];
  });
}
function handedOffParameterTypes(ctx, handoff, paramIndex) {
  const callee = ctx.checker.getTypeAtLocation(handoff.call.expression);
  return callbackParameterTypes(ctx, [callee], handoff.call, handoff.argIndex, paramIndex);
}

// src/inference/value-flow.ts
function ownName(fn, ts) {
  const declaresName = ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn) || ts.isClassDeclaration(fn);
  return declaresName && fn.name && ts.isIdentifier(fn.name) ? fn.name : void 0;
}
function assignedName(ts, left) {
  if (ts.isPropertyAccessExpression(left)) return ts.isIdentifier(left.name) ? left.name : void 0;
  return ts.isIdentifier(left) ? left : void 0;
}
function declaredName(ts, value) {
  const parent = value.parent;
  if (ts.isShorthandPropertyAssignment(parent)) return parent.name;
  const initializes = ts.isBindingElement(parent) || (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) && parent.initializer === value;
  return initializes && ts.isIdentifier(parent.name) ? parent.name : void 0;
}
function bindingNameOf(ts, value) {
  const parent = value.parent;
  const isAssignment = ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === value;
  return isAssignment ? assignedName(ts, parent.left) : declaredName(ts, value);
}
function getReferenceNameNode(fn, ts) {
  const callable = ts.isConstructorDeclaration(fn) ? fn.parent : fn;
  return ownName(callable, ts) ?? (ts.isExpression(callable) ? bindingNameOf(ts, callable) : void 0);
}
function enclosingFunction(node, ts) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionLike(current)) return current;
  }
  return void 0;
}
function applyArguments(call, ts) {
  const list = call.arguments[1];
  if (!list) return [];
  if (ts.isArrayLiteralExpression(list)) {
    return list.elements.filter((element) => !ts.isSpreadElement(element) && !ts.isOmittedExpression(element));
  }
  if (!ts.isIdentifier(list) || list.text !== "arguments") return [];
  const forwarding = enclosingFunction(call, ts);
  return forwarding ? forwarding.parameters.map((parameter) => parameter.name).filter(ts.isIdentifier) : [];
}
function accessOf(node, ts) {
  const { parent } = node;
  return ts.isPropertyAccessExpression(parent) && parent.name === node ? parent : node;
}
function directCall(callee, ts) {
  const call = callee.parent;
  const isCall = (ts.isCallExpression(call) || ts.isNewExpression(call)) && call.expression === callee;
  return isCall ? { node: call, args: call.arguments ?? [] } : void 0;
}
function borrowedCall(callee, ts) {
  const access = callee.parent;
  if (!ts.isPropertyAccessExpression(access) || access.expression !== callee) return void 0;
  const call = access.parent;
  if (!ts.isCallExpression(call) || call.expression !== access) return void 0;
  if (access.name.text === "call") return { node: call, args: call.arguments.slice(1) };
  return access.name.text === "apply" ? { node: call, args: applyArguments(call, ts) } : void 0;
}
function isRequireCallExpression(node, ts) {
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require" && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0]);
}
function requireCallOf(node, ts) {
  const call = node.parent;
  return isRequireCallExpression(call, ts) && call.arguments[0] === node ? call : void 0;
}
function passesThrough(ts, parent, child) {
  if (ts.isParenthesizedExpression(parent)) return true;
  if (ts.isConditionalExpression(parent)) return parent.condition !== child;
  if (!ts.isBinaryExpression(parent)) return false;
  const operator = parent.operatorToken.kind;
  const { SyntaxKind } = ts;
  if (operator === SyntaxKind.AmpersandAmpersandToken) return parent.right === child;
  return operator === SyntaxKind.BarBarToken || operator === SyntaxKind.QuestionQuestionToken;
}
function outermostValue(ts, node) {
  let value = node;
  while (value.parent && passesThrough(ts, value.parent, value)) value = value.parent;
  return value;
}
function argumentReceiver(ctx, call) {
  const { ts, checker } = ctx;
  const callee = call.expression;
  const borrowed = ts.isCallExpression(call) && ts.isPropertyAccessExpression(callee) && callee.name.text === "call";
  const fn = borrowed ? checker.getTypeAtLocation(callee.expression).getCallSignatures()[0]?.getDeclaration() : resolveCalleeDeclaration(ctx, call);
  const hasBody = fn !== void 0 && fn.body !== void 0;
  return hasBody ? { fn, firstArgument: borrowed ? 1 : 0 } : void 0;
}
function receivingParameter(ctx, value) {
  const { ts } = ctx;
  const call = value.parent;
  if (!ts.isCallExpression(call) && !ts.isNewExpression(call)) return void 0;
  const index = call.arguments?.indexOf(value) ?? -1;
  const receiver = index >= 0 ? argumentReceiver(ctx, call) : void 0;
  const parameter = receiver?.fn.parameters[index - receiver.firstArgument];
  return parameter && !parameter.dotDotDotToken && ts.isIdentifier(parameter.name) ? parameter : void 0;
}
function returningFunction(ts, value) {
  const parent = value.parent;
  if (ts.isArrowFunction(parent)) return parent.body === value ? parent : void 0;
  return ts.isReturnStatement(parent) ? enclosingFunction(parent, ts) : void 0;
}
function heldBy(ctx, value, role) {
  const name = bindingNameOf(ctx.ts, value) ?? receivingParameter(ctx, value)?.name;
  return name && { kind: "name", name, role };
}
function returnedBy(ctx, value) {
  const factory = returningFunction(ctx.ts, value);
  const name = factory && getReferenceNameNode(factory, ctx.ts);
  return name && { kind: "name", name, role: "factory" };
}
function handedOff(ctx, value) {
  const call = value.parent;
  if (!ctx.ts.isCallExpression(call)) return void 0;
  const argIndex = call.arguments.indexOf(value);
  return argIndex >= 0 ? { kind: "handoff", handoff: { call, argIndex } } : void 0;
}
function holderOf(ctx, fn) {
  const { ts } = ctx;
  const name = getReferenceNameNode(fn, ts);
  if (name) return { name, role: "value" };
  const anonymous = ts.isFunctionExpression(fn) || ts.isArrowFunction(fn);
  const factory = anonymous ? returnedBy(ctx, outermostValue(ts, fn)) : void 0;
  return factory?.kind === "name" ? factory : void 0;
}
function valueTarget(ctx, reference, role) {
  const { ts } = ctx;
  const value = outermostValue(ts, requireCallOf(reference, ts) ?? accessOf(reference, ts));
  if (role === "factory") {
    const call2 = value.parent;
    const invoked = ts.isCallExpression(call2) && call2.expression === value;
    return invoked ? valueTarget(ctx, call2, "value") : heldBy(ctx, value, "factory");
  }
  const call = directCall(value, ts) ?? borrowedCall(value, ts);
  if (call) return { kind: "call", call };
  return heldBy(ctx, value, "value") ?? returnedBy(ctx, value) ?? handedOff(ctx, value);
}

// src/inference/usage-profile.ts
function emptyProfile() {
  return {
    memberNames: /* @__PURE__ */ new Set(),
    optionalMemberNames: /* @__PURE__ */ new Set(),
    reliedOnMemberNames: /* @__PURE__ */ new Set(),
    guardTypes: [],
    contextualTypes: [],
    assignedValues: [],
    pushedValues: [],
    memberValues: /* @__PURE__ */ new Map(),
    forwardedTo: []
  };
}
var EMPTY_PROFILE = emptyProfile();
function instanceTypeOf(ctx, constructor) {
  const { checker, ts } = ctx;
  const constructorType = checker.getTypeAtLocation(constructor);
  const [signature] = constructorType.getConstructSignatures();
  const symbol = constructorType.getSymbol() ?? checker.getSymbolAtLocation(constructor);
  const instance = signature ? checker.getReturnTypeOfSignature(signature) : symbol && checker.getDeclaredTypeOfSymbol(symbol);
  return instance && !isOpenForUsageInference(ts, instance) ? instance : void 0;
}
function primitiveOfTypeofCheck(ctx, typeOf) {
  const { ts, checker } = ctx;
  const comparison = typeOf.parent;
  if (!ts.isBinaryExpression(comparison)) return void 0;
  const other = comparison.left === typeOf ? comparison.right : comparison.left;
  if (!ts.isStringLiteralLike(other)) return void 0;
  if (other.text === "string") return checker.getStringType();
  if (other.text === "number") return checker.getNumberType();
  if (other.text === "boolean") return checker.getBooleanType();
  return void 0;
}
function literalText(ctx, node) {
  return node && ctx.ts.isStringLiteralLike(node) ? node.text : void 0;
}
function inOperatorMember(ctx, reference) {
  const { ts } = ctx;
  const test = reference.parent;
  const isInTest = ts.isBinaryExpression(test) && test.operatorToken.kind === ts.SyntaxKind.InKeyword && test.right === reference;
  return isInTest ? literalText(ctx, test.left) : void 0;
}
function ownPropertyMethodMember(ctx, reference) {
  const { ts } = ctx;
  const access = reference.parent;
  const isHasOwn = ts.isPropertyAccessExpression(access) && access.expression === reference && access.name.text === "hasOwnProperty";
  const call = access.parent;
  return isHasOwn && ts.isCallExpression(call) && call.expression === access ? literalText(ctx, call.arguments[0]) : void 0;
}
function ownPropertyCallMember(ctx, reference) {
  const { ts } = ctx;
  const call = reference.parent;
  if (!ts.isCallExpression(call) || call.arguments[0] !== reference) return void 0;
  const callee = call.expression;
  const isHasOwnCall = ts.isPropertyAccessExpression(callee) && callee.name.text === "call" && ts.isPropertyAccessExpression(callee.expression) && callee.expression.name.text === "hasOwnProperty";
  return isHasOwnCall ? literalText(ctx, call.arguments[1]) : void 0;
}
function presenceTestedMember(ctx, reference) {
  return inOperatorMember(ctx, reference) ?? ownPropertyMethodMember(ctx, reference) ?? ownPropertyCallMember(ctx, reference);
}
function isTriggerAccess(ctx, access) {
  const trigger = ctx.triggerPosition;
  return trigger !== void 0 && access.expression.getEnd() <= trigger && trigger <= access.name.getEnd();
}
function declaredArgumentType(ctx, signature, index, call) {
  const parameter = signature.getParameters()[index];
  const declaration = parameter?.valueDeclaration;
  if (!parameter || declaration && ctx.ts.isParameter(declaration) && declaration.dotDotDotToken) return void 0;
  return ctx.checker.getTypeOfSymbolAtLocation(parameter, call);
}
function argumentType(ctx, call, reference, index) {
  const { ts, checker } = ctx;
  const argumentCount = call.arguments?.length ?? 0;
  const callee = checker.getTypeAtLocation(call.expression);
  const signatures = ts.isNewExpression(call) ? callee.getConstructSignatures() : callee.getCallSignatures();
  const overloads = signatures.filter((signature) => acceptsArgumentCount(ctx, signature, argumentCount));
  if (overloads.length <= 1) return checker.getContextualType(reference);
  const [first, ...rest] = overloads.map((signature) => declaredArgumentType(ctx, signature, index, call));
  return first && rest.every((type) => type === first) ? first : void 0;
}
function usedAsType(ctx, reference) {
  const { ts, checker } = ctx;
  const call = reference.parent;
  const isCall = ts.isCallExpression(call) || ts.isNewExpression(call);
  const index = isCall ? call.arguments?.indexOf(reference) ?? -1 : -1;
  return isCall && index >= 0 ? argumentType(ctx, call, reference, index) : checker.getContextualType(reference);
}
function isReferenceTo(ctx, target, node) {
  const isName = ctx.ts.isIdentifier(node) && node !== target.declarationName && node.text === target.declarationName.text && ctx.checker.getSymbolAtLocation(node) === target.symbol;
  return isName || isStoredMemberRead(ctx, target.storedIn, node);
}
function testsPresence(ctx, target, condition) {
  const visit = (node) => target.mayReference(node) && (isReferenceTo(ctx, target, node) && presenceTestedMember(ctx, node) !== void 0 || ctx.ts.forEachChild(node, visit) === true);
  return visit(condition);
}
function alwaysExits(ctx, statement) {
  const { ts } = ctx;
  const last = ts.isBlock(statement) ? statement.statements[statement.statements.length - 1] : statement;
  return last !== void 0 && (ts.isReturnStatement(last) || ts.isThrowStatement(last));
}
function statementsAfterPresenceExit(ctx, target, statements) {
  const { ts } = ctx;
  const guard = statements.findIndex(
    (statement) => ts.isIfStatement(statement) && !statement.elseStatement && alwaysExits(ctx, statement.thenStatement) && testsPresence(ctx, target, statement.expression)
  );
  return guard < 0 ? [] : statements.slice(guard + 1);
}
function branchingOf(ts, node) {
  if (ts.isIfStatement(node)) {
    const branches = node.elseStatement ? [node.thenStatement, node.elseStatement] : [node.thenStatement];
    return { condition: node.expression, branches };
  }
  if (ts.isConditionalExpression(node)) return { condition: node.condition, branches: [node.whenTrue, node.whenFalse] };
  const isAnd = ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;
  return isAnd ? { condition: node.left, branches: [node.right] } : void 0;
}
function variantBranches(ctx, target, node) {
  const { ts } = ctx;
  if (ts.isBlock(node) || ts.isSourceFile(node)) return statementsAfterPresenceExit(ctx, target, node.statements);
  const branching = branchingOf(ts, node);
  return branching && testsPresence(ctx, target, branching.condition) ? branching.branches : [];
}
function recordMember(profile, name, optional) {
  profile.memberNames.add(name);
  if (optional) profile.optionalMemberNames.add(name);
}
function pushDefined(list, value) {
  if (value !== void 0) list.push(value);
}
function leftOperandOf(ctx, reference, operator) {
  const parent = reference.parent;
  const matches = ctx.ts.isBinaryExpression(parent) && parent.left === reference;
  return matches && parent.operatorToken.kind === operator ? parent : void 0;
}
function accessedMemberName(ctx, access) {
  if (!ctx.ts.isPropertyAccessExpression(access)) return literalText(ctx, access.argumentExpression);
  return isTriggerAccess(ctx, access) ? void 0 : access.name.text;
}
function recordPresenceTest({ ctx, reference }, profile) {
  const member = presenceTestedMember(ctx, reference);
  if (member !== void 0) recordMember(profile, member, true);
  return member !== void 0;
}
var ELEMENT_ADDING_METHODS = /* @__PURE__ */ new Set(["push", "unshift"]);
function valueAssignedTo(ctx, access) {
  const { ts } = ctx;
  const assignment = access.parent;
  const isAssignment = ts.isBinaryExpression(assignment) && assignment.left === access && assignment.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  return isAssignment ? assignment.right : void 0;
}
function addedElements(ctx, access, member) {
  const { ts } = ctx;
  const call = access.parent;
  if (member === void 0 || !ELEMENT_ADDING_METHODS.has(member)) return void 0;
  if (!ts.isCallExpression(call) || call.expression !== access) return void 0;
  return call.arguments.filter((argument) => !ts.isSpreadElement(argument));
}
function recordWrite(ctx, access, member, profile) {
  const added = addedElements(ctx, access, member);
  const value = added ? void 0 : valueAssignedTo(ctx, access);
  if (added) profile.pushedValues.push(...added);
  else if (value && member !== void 0) {
    profile.memberValues.set(member, [...profile.memberValues.get(member) ?? [], value]);
  } else if (value && ctx.ts.isElementAccessExpression(access)) profile.pushedValues.push(value);
}
function recordMemberAccess({ ctx, reference, inVariantBranch }, profile) {
  const { ts } = ctx;
  const access = reference.parent;
  const isAccess = ts.isPropertyAccessExpression(access) || ts.isElementAccessExpression(access);
  if (!isAccess || access.expression !== reference) return false;
  const member = accessedMemberName(ctx, access);
  if (member !== void 0) recordMember(profile, member, inVariantBranch);
  if (member !== void 0 && !isTestedOrAlternative(access, ts)) profile.reliedOnMemberNames.add(member);
  recordWrite(ctx, access, member, profile);
  return true;
}
function recordTypeofTest({ ctx, reference }, profile) {
  const typeOf = reference.parent;
  if (!ctx.ts.isTypeOfExpression(typeOf)) return false;
  pushDefined(profile.guardTypes, primitiveOfTypeofCheck(ctx, typeOf));
  return true;
}
function recordInstanceofTest({ ctx, reference }, profile) {
  const test = leftOperandOf(ctx, reference, ctx.ts.SyntaxKind.InstanceOfKeyword);
  if (test) pushDefined(profile.guardTypes, instanceTypeOf(ctx, test.right));
  return test !== void 0;
}
function recordAssignment({ ctx, reference }, profile) {
  const assignment = leftOperandOf(ctx, reference, ctx.ts.SyntaxKind.EqualsToken);
  if (assignment) profile.assignedValues.push(assignment.right);
  return assignment !== void 0;
}
function recordForwarding({ ctx, reference, inVariantBranch }, profile) {
  const parameter = receivingParameter(ctx, reference);
  if (parameter && !hasExplicitParameterType(parameter, ctx.ts)) {
    profile.forwardedTo.push({ parameter, optional: inVariantBranch });
  }
  return false;
}
function recordContextualUse({ ctx, target, reference }, profile) {
  if (ctx.checker.getTypeAtLocation(reference) === target.declaredType) {
    pushDefined(profile.contextualTypes, usedAsType(ctx, reference));
  }
  return true;
}
var REFERENCE_RECORDERS = [
  recordPresenceTest,
  recordMemberAccess,
  recordTypeofTest,
  recordInstanceofTest,
  recordAssignment,
  recordForwarding,
  recordContextualUse
];
function recordReference(use, profile) {
  REFERENCE_RECORDERS.some((record2) => record2(use, profile));
}
function collectProfile(ctx, target, scope) {
  const profile = emptyProfile();
  const visit = (node, inVariantBranch) => {
    if (!target.mayReference(node)) return;
    if (isReferenceTo(ctx, target, node)) recordReference({ ctx, target, reference: node, inVariantBranch }, profile);
    const branches = inVariantBranch ? [] : variantBranches(ctx, target, node);
    ctx.ts.forEachChild(node, (child) => visit(child, inVariantBranch || branches.includes(child)));
  };
  visit(scope, false);
  for (const name of profile.memberNames) {
    if (!profile.reliedOnMemberNames.has(name)) profile.optionalMemberNames.add(name);
  }
  return profile;
}
function enclosingFunctionBody(ctx, node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ctx.ts.isFunctionLike(current)) return current.body;
  }
  return void 0;
}
function profileScope(ctx, declaration, storedIn) {
  if (storedIn.size > 0) return declaration.getSourceFile();
  return ctx.ts.isParameter(declaration) ? declaration.parent.body : enclosingFunctionBody(ctx, declaration) ?? declaration.getSourceFile();
}
function ownProfileOf(ctx, declaration) {
  const { ts, checker } = ctx;
  const declarationName = declaration.name;
  if (!ts.isIdentifier(declarationName)) return EMPTY_PROFILE;
  const symbol = checker.getSymbolAtLocation(declarationName);
  const cached = symbol && ctx.profiles.get(symbol);
  if (!symbol || cached) return cached ?? EMPTY_PROFILE;
  const storedIn = ts.isParameter(declaration) ? thisMembersStoring(ctx, declaration) : /* @__PURE__ */ new Set();
  const scope = profileScope(ctx, declaration, storedIn);
  if (!scope) return EMPTY_PROFILE;
  const declaredType = checker.getTypeOfSymbolAtLocation(symbol, declarationName);
  const mayReference = spellingFilter(scope, [declarationName.text, ...[...storedIn].map((member) => member.name)]);
  const profile = collectProfile(ctx, { symbol, declarationName, declaredType, storedIn, mayReference }, scope);
  ctx.profiles.set(symbol, profile);
  return profile;
}
function forwardedProfiles(ctx, declaration, profile) {
  const reached = [];
  const seen = /* @__PURE__ */ new Set([declaration]);
  let frontier = profile.forwardedTo;
  for (let hop = 0; hop < MAX_USAGE_FORWARDING_HOPS && frontier.length > 0; hop++) {
    const unseen = frontier.filter(({ parameter }) => !seen.has(parameter) && seen.add(parameter));
    const profiles = unseen.map(({ parameter, optional }) => ({ profile: ownProfileOf(ctx, parameter), optional }));
    reached.push(...profiles);
    frontier = profiles.flatMap(
      ({ profile: next, optional }) => next.forwardedTo.map((use) => ({ parameter: use.parameter, optional: optional || use.optional }))
    );
  }
  return reached;
}
function usageProfileOf(ctx, declaration) {
  const own = ownProfileOf(ctx, declaration);
  if (own.forwardedTo.length === 0) return own;
  const members = { memberNames: new Set(own.memberNames), optionalMemberNames: new Set(own.optionalMemberNames) };
  const contextualTypes = [...own.contextualTypes];
  for (const { profile, optional } of forwardedProfiles(ctx, declaration, own)) {
    for (const name of profile.memberNames) {
      recordMember(members, name, optional || profile.optionalMemberNames.has(name));
    }
    contextualTypes.push(...profile.contextualTypes);
  }
  return { ...own, ...members, contextualTypes };
}

// src/inference/member-values.ts
function declaredValue(ctx, declaration) {
  const { ts } = ctx;
  if (ts.isPropertyAssignment(declaration) || ts.isPropertyDeclaration(declaration)) return declaration.initializer;
  if (ts.isShorthandPropertyAssignment(declaration)) return declaration.name;
  const assignment = ts.isBinaryExpression(declaration) ? declaration : declaration.parent;
  const isAssignment = assignment !== void 0 && ts.isBinaryExpression(assignment) && assignment.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  return isAssignment ? assignment.right : void 0;
}
function memberValueExpressions(ctx, member) {
  return (member.declarations ?? []).flatMap((declaration) => declaredValue(ctx, declaration) ?? []);
}
function localMemberValues(ctx, receiver, memberName) {
  const { ts } = ctx;
  const declaration = ts.isIdentifier(receiver) ? valueDeclarationOf(ctx, receiver) : void 0;
  const isLocal = declaration && (ts.isParameter(declaration) || ts.isVariableDeclaration(declaration));
  return isLocal ? usageProfileOf(ctx, declaration).memberValues.get(memberName) ?? [] : [];
}
function valueDeclarationOf(ctx, identifier) {
  const { ts, checker } = ctx;
  const shorthand = ts.isShorthandPropertyAssignment(identifier.parent) ? identifier.parent : void 0;
  const symbol = shorthand ? checker.getShorthandAssignmentValueSymbol(shorthand) : checker.getSymbolAtLocation(identifier);
  return symbol?.valueDeclaration;
}

// src/inference/bindings.ts
var NO_BINDINGS = /* @__PURE__ */ new Map();
function withBindings(ctx, bindings, compute) {
  const previous = ctx.bindings;
  ctx.bindings = bindings;
  try {
    return compute();
  } finally {
    ctx.bindings = previous;
  }
}
function argumentBindings(ctx, fn, args, depth) {
  const { ts } = ctx;
  const outer = ctx.bindings;
  const bindings = new Map(outer);
  for (const [index, parameter] of fn.parameters.entries()) {
    const argument = args[index];
    if (!argument || ts.isSpreadElement(argument) || parameter.dotDotDotToken) break;
    if (ts.isIdentifier(parameter.name)) bindings.set(parameter, { argument, depth, outer });
  }
  return bindings.size > outer.size ? bindings : void 0;
}
function boundArgument(ctx, expr) {
  const { ts } = ctx;
  if (ctx.bindings.size === 0 || !ts.isIdentifier(expr)) return void 0;
  const declaration = valueDeclarationOf(ctx, expr);
  return declaration && ts.isParameter(declaration) ? ctx.bindings.get(declaration) : void 0;
}
function boundFunction(ctx, expr) {
  let binding = boundArgument(ctx, expr);
  while (binding) {
    const fn = functionOf(ctx, binding.argument);
    if (fn) return fn;
    const { argument, outer } = binding;
    binding = withBindings(ctx, outer, () => boundArgument(ctx, argument));
  }
  return void 0;
}
function boundCallback(ctx, call) {
  const invocation = invocationOf(call, ctx.ts);
  const fn = invocation && boundFunction(ctx, invocation.callee);
  return fn && { fn, args: invocation.args };
}
function hasAnyTypeArgument(ctx, type) {
  const { ts, checker } = ctx;
  if (!(type.flags & ts.TypeFlags.Object)) return false;
  if (!(type.objectFlags & ts.ObjectFlags.Reference)) return false;
  return checker.getTypeArguments(type).some((argument) => isAnyType(ts, argument));
}
function narrows(ctx, general, types) {
  const { checker } = ctx;
  if (types.length === 0) return false;
  if (general.length === 0) return true;
  if (typeof checker.isTypeAssignableTo !== "function") return false;
  return types.every((type) => general.some((part) => checker.isTypeAssignableTo(type, part)));
}

// src/inference/context.ts
function contextForProgram(ts, program, host = {}, triggerPosition) {
  return {
    ts,
    program,
    checker: program.getTypeChecker(),
    visiting: /* @__PURE__ */ new Set(),
    memo: /* @__PURE__ */ new Map(),
    referenceBudget: MAX_REFERENCES_PER_REQUEST,
    searchBudget: MAX_SEARCHES_PER_REQUEST,
    callSiteMemo: /* @__PURE__ */ new Map(),
    typeDisplayStrings: /* @__PURE__ */ new Map(),
    profiles: /* @__PURE__ */ new Map(),
    cycleHits: 0,
    bindings: NO_BINDINGS,
    host,
    triggerPosition
  };
}
function withCycleGuard(ctx, node, fallback, compute) {
  if (ctx.visiting.has(node)) {
    ctx.cycleHits++;
    return fallback;
  }
  ctx.visiting.add(node);
  try {
    return compute();
  } finally {
    ctx.visiting.delete(node);
  }
}
function withInferenceGuards(ctx, node, depth, compute) {
  const unbound = ctx.bindings.size === 0;
  const cached = unbound || !isInBoundFunction(ctx, node) ? ctx.memo.get(node) : void 0;
  if (cached && cached.atDepth <= depth) return cached.types;
  if (depth > MAX_INFERENCE_DEPTH) return [];
  return withCycleGuard(ctx, node, [], () => {
    const cycleHitsBefore = ctx.cycleHits;
    const types = compute();
    if (unbound && ctx.cycleHits === cycleHitsBefore) ctx.memo.set(node, { atDepth: depth, types });
    return types;
  });
}
function isInBoundFunction(ctx, node) {
  const file = node.getSourceFile();
  for (const parameter of ctx.bindings.keys()) {
    const fn = parameter.parent;
    if (fn.getSourceFile() === file && node.pos >= fn.pos && node.end <= fn.end) return true;
  }
  return false;
}

// src/inference/super-module.ts
function isSuperModuleAccess(expr, ts) {
  return ts.isIdentifier(expr.expression) && expr.expression.text === "module" && expr.name.text === "superModule";
}
function findSuperModuleFile(ctx, fromFileName) {
  const { program } = ctx;
  const superPath = ctx.host.resolveSuperModulePath?.(fromFileName);
  if (!superPath) return void 0;
  const direct = program.getSourceFile(superPath);
  if (direct) return direct;
  const target = superPath.toLowerCase();
  return program.getSourceFiles().find((sf) => sf.fileName.toLowerCase() === target);
}
function collectExportAssignments(sf, ts) {
  const full = [];
  const members = [];
  for (const stmt of sf.statements) {
    const assignment = memberAssignmentOf(stmt, ts);
    if (!assignment) continue;
    const { binary, target } = assignment;
    if (isExportsObject(target.expression, ts)) members.push({ name: target.name.text, expr: binary.right });
    else if (isModuleExports(target, ts)) full.push(binary);
  }
  return { full, members };
}
function isConcreteExportAssignment(ctx, bin) {
  const { ts, checker } = ctx;
  const exportsType = checker.getTypeAtLocation(bin.left);
  if (isAnyType(ts, exportsType)) return false;
  return checker.getPropertiesOfType(checker.getApparentType(exportsType)).length > 0;
}
function traceSuperModuleAccess(ts, checker, expr) {
  if (ts.isPropertyAccessExpression(expr) && isSuperModuleAccess(expr, ts)) return expr;
  if (ts.isIdentifier(expr)) {
    const decl = checker.getSymbolAtLocation(expr)?.valueDeclaration;
    if (decl && ts.isVariableDeclaration(decl) && decl.initializer && ts.isPropertyAccessExpression(decl.initializer) && isSuperModuleAccess(decl.initializer, ts)) {
      return decl.initializer;
    }
  }
  return void 0;
}
function passesThrough2(ctx, exports2) {
  const { ts, checker } = ctx;
  return exports2.full.some(
    (bin) => !isConcreteExportAssignment(ctx, bin) || traceSuperModuleAccess(ts, checker, bin.right) !== void 0
  );
}
function* superModuleLevels(ctx, superAccess) {
  const seen = /* @__PURE__ */ new Set();
  let fromFileName = superAccess.getSourceFile().fileName;
  for (let hop = 0; hop < MAX_SUPERMODULE_HOPS; hop++) {
    const superFile = findSuperModuleFile(ctx, fromFileName);
    if (!superFile || seen.has(superFile)) return;
    seen.add(superFile);
    const exports2 = collectExportAssignments(superFile, ctx.ts);
    yield exports2;
    if (!passesThrough2(ctx, exports2)) return;
    fromFileName = superFile.fileName;
  }
}
function superModuleExportTypes(ctx, assignment, resolve) {
  const { ts, checker } = ctx;
  const concrete = isConcreteExportAssignment(ctx, assignment);
  const types = concrete ? [checker.getTypeAtLocation(assignment.left)] : [];
  if (!concrete || traceSuperModuleAccess(ts, checker, assignment.right)) types.push(...resolve(assignment.right));
  return types;
}
function resolveSuperModuleTypes(ctx, expr, resolve) {
  const superFile = findSuperModuleFile(ctx, expr.getSourceFile().fileName);
  if (!superFile) return [];
  return withCycleGuard(
    ctx,
    superFile,
    [],
    () => dedupeTypes(
      ctx,
      collectExportAssignments(superFile, ctx.ts).full.flatMap(
        (assignment) => superModuleExportTypes(ctx, assignment, resolve)
      )
    )
  );
}
function resolveSuperModuleMemberTypes(ctx, superAccess, memberName, resolve) {
  for (const { members } of superModuleLevels(ctx, superAccess)) {
    const matches = members.filter((member) => member.name === memberName);
    if (matches.length === 0) continue;
    return dedupeKnownTypes(
      ctx,
      matches.flatMap((member) => resolve(member.expr))
    );
  }
  return [];
}
function collectSuperModuleAugmentedMembers(ctx, expr) {
  const { ts, checker } = ctx;
  const superAccess = traceSuperModuleAccess(ts, checker, expr);
  if (!superAccess) return [];
  const out = [];
  const seenNames = /* @__PURE__ */ new Set();
  for (const { members } of superModuleLevels(ctx, superAccess)) {
    for (const member of members) {
      if (seenNames.has(member.name)) continue;
      seenNames.add(member.name);
      out.push({ name: member.name, isMethod: checker.getTypeAtLocation(member.expr).getCallSignatures().length > 0 });
    }
  }
  return out;
}

// src/inference/callback-arguments.ts
var NO_CALLBACK_USES = { passed: [], forwarded: [] };
function isFedBack(ctx, call, argument) {
  const { ts, checker } = ctx;
  const assignment = call.parent;
  const assigns = ts.isBinaryExpression(assignment) && assignment.right === call && assignment.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(assignment.left);
  return assigns && ts.isIdentifier(argument) && checker.getSymbolAtLocation(assignment.left) === checker.getSymbolAtLocation(argument);
}
function callbackUses(ctx, helper, callbackIndex, paramIndex) {
  const { ts, checker } = ctx;
  const parameter = helper.parameters[callbackIndex];
  const body = helper.body;
  if (!body || !parameter || parameter.dotDotDotToken || !ts.isIdentifier(parameter.name)) return NO_CALLBACK_USES;
  const { text } = parameter.name;
  const symbol = checker.getSymbolAtLocation(parameter.name);
  const namesCallback = (node) => ts.isIdentifier(node) && node.text === text && checker.getSymbolAtLocation(node) === symbol;
  const passed = [];
  const forwarded = [];
  const record2 = (call) => {
    const invocation = invocationOf(call, ts);
    if (invocation && namesCallback(invocation.callee)) {
      const argument = argumentAt(ts, invocation.args, paramIndex);
      if (argument && !isFedBack(ctx, call, argument)) passed.push(argument);
      return;
    }
    const argIndex = call.arguments.findIndex(namesCallback);
    if (argIndex >= 0) forwarded.push({ call, argIndex });
  };
  const spellsCallback = spellingFilter(body, [text]);
  const visit = (node) => {
    if (!spellsCallback(node)) return;
    if (ts.isCallExpression(node)) record2(node);
    ts.forEachChild(node, visit);
  };
  visit(body);
  return { passed, forwarded };
}
function argumentAt(ts, args, index) {
  const known = args.slice(0, index + 1);
  return known.length > index && !known.some((arg) => ts.isSpreadElement(arg)) ? known[index] : void 0;
}

// src/inference/reference-search.ts
var import_node_diagnostics_channel = __toESM(require("node:diagnostics_channel"));
var searchChannel = import_node_diagnostics_channel.default.channel("@salesforce/b2c-script-types:reference-search");
var MAX_ALIAS_LINKS = 4;
var scannedNames = /* @__PURE__ */ new WeakMap();
var referencesByProgram = /* @__PURE__ */ new WeakMap();
function namesIn(ts, file) {
  const parsed = file.identifiers;
  if (parsed instanceof Map) return parsed;
  let names = scannedNames.get(file);
  if (!names) {
    const scanned = /* @__PURE__ */ new Set();
    const scanner = ts.createScanner(file.languageVersion, true, file.languageVariant, file.text);
    for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
      if (kind === ts.SyntaxKind.Identifier) scanned.add(scanner.getTokenValue());
    }
    names = scanned;
    scannedNames.set(file, names);
  }
  return names;
}
function identifiersNamed(ts, file, text) {
  const spells = spellingFilter(file, [text]);
  const found = [];
  const visit = (node) => {
    if (!spells(node)) return;
    if (!ts.isIdentifier(node)) ts.forEachChild(node, visit);
    else if (node.text === text) found.push(node);
  };
  visit(file);
  return found;
}
function symbolsAt(ctx, name) {
  const { ts, checker } = ctx;
  const symbol = checker.getSymbolAtLocation(name);
  const value = ts.isShorthandPropertyAssignment(name.parent) ? checker.getShorthandAssignmentValueSymbol(name.parent) : void 0;
  return [symbol, value].filter((s) => s !== void 0);
}
function withRoots(ctx, symbol) {
  return [symbol, ...ctx.checker.getRootSymbols(symbol)];
}
function identitiesOf(ctx, name) {
  const { ts, checker } = ctx;
  return symbolsAt(ctx, name).flatMap((symbol) => {
    const links = [];
    let link = symbol;
    for (let hops = 0; link && hops < MAX_ALIAS_LINKS; hops++) {
      links.push(...withRoots(ctx, link));
      link = link.flags & ts.SymbolFlags.Alias ? checker.getImmediateAliasedSymbol(link) : void 0;
    }
    return links;
  });
}
function readsProject(target) {
  return target.homeFile === void 0 || target.module !== void 0;
}
function moduleOf(ctx, symbol) {
  const { ts } = ctx;
  if (symbol.valueDeclaration && ts.isSourceFile(symbol.valueDeclaration)) return symbol.valueDeclaration;
  return symbol.escapedName === ts.InternalSymbolName.ExportEquals ? symbol.declarations?.[0]?.getSourceFile() : void 0;
}
function declaresScopedName(ts, declaration) {
  return ts.isVariableDeclaration(declaration) || ts.isBindingElement(declaration) || ts.isParameter(declaration) || ts.isFunctionDeclaration(declaration) || ts.isFunctionExpression(declaration) || ts.isClassDeclaration(declaration) || ts.isClassExpression(declaration);
}
function homeFileOf(ctx, symbol) {
  const { ts, checker } = ctx;
  const declarations = symbol.declarations ?? [];
  const file = declarations[0]?.getSourceFile();
  if (!file || file.isDeclarationFile || declarations.some((d) => d.getSourceFile() !== file)) return void 0;
  if (!declarations.every((declaration) => declaresScopedName(ts, declaration))) return void 0;
  if (checker.getExportSymbolOfSymbol(symbol) !== symbol) return void 0;
  const isGlobal = checker.resolveName(symbol.name, void 0, ts.SymbolFlags.Value, false) === symbol;
  return isGlobal ? void 0 : file;
}
function sharedHomeFile(ctx, symbols) {
  const files = new Set(symbols.map((symbol) => homeFileOf(ctx, symbol)));
  const [file] = files;
  return files.size === 1 ? file : void 0;
}
function searchTargetOf(ctx, name) {
  const own = symbolsAt(ctx, name);
  const symbols = new Set(own.flatMap((symbol) => withRoots(ctx, symbol)));
  const declarations = new Set([...symbols].flatMap((symbol) => symbol.declarations ?? []));
  const module2 = own.map((symbol) => moduleOf(ctx, symbol)).find((file) => file !== void 0);
  return { name, symbols, declarations, homeFile: module2 ?? sharedHomeFile(ctx, own), module: module2 };
}
function standsFor(ctx, candidate, target) {
  return identitiesOf(ctx, candidate).some(
    (symbol) => target.symbols.has(symbol) || (symbol.declarations ?? []).some((declaration) => target.declarations.has(declaration))
  );
}
function modulePathsIn(ctx, file) {
  const { ts } = ctx;
  const imports = file.imports;
  if (Array.isArray(imports) && imports.every((node) => ts.isStringLiteralLike(node))) return imports;
  return identifiersNamed(ts, file, "require").flatMap((callee) => {
    const call = callee.parent;
    const path6 = ts.isCallExpression(call) && call.expression === callee ? call.arguments[0] : void 0;
    return path6 && ts.isStringLiteralLike(path6) ? [path6] : [];
  });
}
function loadedAs(module2) {
  const segments = module2.fileName.replace(/\.[^./]+$/, "").split("/");
  const last = segments.pop() ?? "";
  return last === "index" ? segments.pop() ?? last : last;
}
function modulePathsLoading(ctx, module2, files) {
  const text = loadedAs(module2);
  return files.flatMap(
    (file) => modulePathsIn(ctx, file).filter(
      (path6) => path6.text.includes(text) && ctx.checker.getSymbolAtLocation(path6)?.valueDeclaration === module2
    )
  );
}
function throwIfCancelled(ctx) {
  if (ctx.host.isCancellationRequested?.()) throw new ctx.ts.OperationCanceledException();
}
function runSearch(ctx, target) {
  const { ts, program } = ctx;
  const text = target.name.text;
  const projectFiles = program.getSourceFiles().filter((file) => !file.isDeclarationFile);
  const references = [];
  for (const file of target.homeFile ? [target.homeFile] : projectFiles) {
    if (!namesIn(ts, file).has(text)) continue;
    throwIfCancelled(ctx);
    references.push(...identifiersNamed(ts, file, text).filter((candidate) => standsFor(ctx, candidate, target)));
  }
  if (target.module) references.push(...modulePathsLoading(ctx, target.module, projectFiles));
  return references;
}
function searchReferences(ctx, name) {
  let cache = referencesByProgram.get(ctx.program);
  if (!cache) {
    cache = /* @__PURE__ */ new Map();
    referencesByProgram.set(ctx.program, cache);
  }
  let references = cache.get(name);
  if (!references) {
    throwIfCancelled(ctx);
    const target = searchTargetOf(ctx, name);
    if (searchChannel.hasSubscribers) searchChannel.publish({ name: name.text, projectWide: readsProject(target) });
    references = runSearch(ctx, target);
    cache.set(name, references);
  }
  return references;
}

// src/inference/call-sites.ts
function isFunctionLocal(ts, name) {
  const declaration = name.parent;
  if (ts.isParameter(declaration)) return true;
  const isVariable = ts.isVariableDeclaration(declaration) || ts.isBindingElement(declaration);
  return isVariable && enclosingFunction(declaration, ts) !== void 0;
}
function holderKey({ name, role }) {
  const sourceFile = name.getSourceFile();
  return `${role}:${sourceFile.fileName}:${name.getStart(sourceFile)}`;
}
function claimSearch(ctx, next, searched) {
  const key = holderKey(next);
  const charged = !isFunctionLocal(ctx.ts, next.name);
  if (searched.has(key) || charged && ctx.searchBudget <= 0) return false;
  searched.add(key);
  if (charged) ctx.searchBudget--;
  return true;
}
function collectCallSites(ctx, holder) {
  const key = holderKey(holder);
  const memoized = ctx.callSiteMemo.get(key);
  if (memoized) return memoized;
  const found = { calls: [], handoffs: [] };
  const searched = /* @__PURE__ */ new Set();
  let frontier = [holder];
  let localBudget = Math.min(MAX_REFERENCES_PER_CALL, ctx.referenceBudget);
  for (let hop = 0; hop <= MAX_REFERENCE_HOPS && frontier.length > 0 && localBudget > 0; hop++) {
    const nextFrontier = [];
    for (const next of frontier) {
      if (localBudget <= 0) break;
      if (claimSearch(ctx, next, searched)) {
        localBudget = collectCallsFromName(ctx, next, found, nextFrontier, localBudget);
      }
    }
    frontier = nextFrontier;
  }
  ctx.callSiteMemo.set(key, found);
  return found;
}
function collectCallsFromName(ctx, next, found, nextFrontier, localBudget) {
  for (const reference of searchReferences(ctx, next.name)) {
    if (localBudget <= 0) break;
    localBudget--;
    ctx.referenceBudget--;
    const target = valueTarget(ctx, reference, next.role);
    if (target?.kind === "name") nextFrontier.push(target);
    else if (target) record(found, target);
  }
  return localBudget;
}
function record(found, target) {
  if (target.kind === "call") {
    if (!found.calls.some((site) => site.node === target.call.node)) found.calls.push(target.call);
  } else if (!found.handoffs.some((handoff) => handoff.call === target.handoff.call)) {
    found.handoffs.push(target.handoff);
  }
}
function forwardedParameter(ctx, argument) {
  const { ts, checker } = ctx;
  if (!ts.isIdentifier(argument) || boundArgument(ctx, argument)) return void 0;
  const declaration = valueDeclarationOf(ctx, argument);
  if (!declaration || !ts.isParameter(declaration) || declaration.initializer) return void 0;
  if (hasExplicitParameterType(declaration, ts)) return void 0;
  return informativeParts(ctx, checker.getTypeAtLocation(argument)).length === 0 ? declaration : void 0;
}

// src/inference/ambient-index.ts
var classesByFile = /* @__PURE__ */ new WeakMap();
var classesByProgram = /* @__PURE__ */ new WeakMap();
function indexDeclaration(ctx, statement) {
  const { ts, checker } = ctx;
  if (!(ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement)) || !statement.name) return void 0;
  const symbol = checker.getSymbolAtLocation(statement.name);
  if (!symbol) return void 0;
  const memberNames = new Set(checker.getPropertiesOfType(checker.getDeclaredTypeOfSymbol(symbol)).map((m) => m.name));
  if (memberNames.size === 0) return void 0;
  return { name: statement.name.text, memberNames, declaration: statement };
}
function indexFile(ctx, sourceFile) {
  const cached = classesByFile.get(sourceFile);
  if (cached) return cached;
  const classes = sourceFile.statements.flatMap((statement) => indexDeclaration(ctx, statement) ?? []);
  classesByFile.set(sourceFile, classes);
  return classes;
}
function getAmbientClasses(ctx) {
  const { program } = ctx;
  const cached = classesByProgram.get(program);
  if (cached) return cached;
  const classes = program.getSourceFiles().filter((sourceFile) => sourceFile.isDeclarationFile && !program.isSourceFileDefaultLibrary(sourceFile)).flatMap((sourceFile) => indexFile(ctx, sourceFile));
  classesByProgram.set(program, classes);
  return classes;
}
function ambientClassesWithMembers(ctx, memberNames) {
  const names = [...memberNames];
  return getAmbientClasses(ctx).filter((ambientClass) => names.every((name) => ambientClass.memberNames.has(name)));
}
function ambientClassType(ctx, ambientClass) {
  const { checker } = ctx;
  const name = ambientClass.declaration.name;
  const symbol = name && checker.getSymbolAtLocation(name);
  return symbol ? checker.getDeclaredTypeOfSymbol(symbol) : void 0;
}
function findAmbientClassType(ctx, name) {
  const named = getAmbientClasses(ctx).filter((ambientClass) => ambientClass.name === name);
  const preferred = named.find((ambientClass) => ambientClass.declaration.getSourceFile().fileName.includes("/dw/")) ?? named[0];
  return preferred && ambientClassType(ctx, preferred);
}
function builtinValueTypes(ctx) {
  const { ts, checker } = ctx;
  return BUILTIN_VALUE_TYPES.flatMap((name) => {
    const symbol = checker.resolveName(name, void 0, ts.SymbolFlags.Type, false);
    return symbol ? [checker.getDeclaredTypeOfSymbol(symbol)] : [];
  });
}

// src/inference/framework-contracts.ts
var FRAMEWORK_CONTRACTS = [
  {
    directory: "/cartridge/experience/components/",
    functionName: "render",
    parameterTypes: ["ComponentScriptContext", "Map"]
  },
  {
    directory: "/cartridge/experience/pages/",
    functionName: "render",
    parameterTypes: ["PageScriptContext", "Map"]
  }
];
function frameworkParameterTypes(ctx, fn, paramIndex) {
  const functionName = getReferenceNameNode(fn, ctx.ts)?.text;
  if (!functionName) return [];
  const fileName = fn.getSourceFile().fileName.replace(/\\/g, "/");
  const contract = FRAMEWORK_CONTRACTS.find(
    (candidate) => candidate.functionName === functionName && fileName.includes(candidate.directory)
  );
  const typeName = contract?.parameterTypes[paramIndex];
  const type = typeName ? findAmbientClassType(ctx, typeName) : void 0;
  return type ? [type] : [];
}

// src/inference/generic-calls.ts
function isTypeParameterReference(ts, node, name) {
  return node !== void 0 && ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text === name && node.typeArguments === void 0;
}
function returnedTypeParameter(ts, declaration) {
  const result = declaration.type;
  const name = result && ts.isTypeReferenceNode(result) && ts.isIdentifier(result.typeName) && result.typeName.text;
  return name && declaration.typeParameters?.some((parameter) => parameter.name.text === name) ? name : void 0;
}
function genericResultSource(ctx, call) {
  const { ts, checker } = ctx;
  const declaration = checker.getResolvedSignature(call)?.declaration;
  if (!declaration || ts.isJSDocSignature(declaration)) return void 0;
  const typeParameter = returnedTypeParameter(ts, declaration);
  if (!typeParameter) return void 0;
  for (const [index, parameter] of declaration.parameters.entries()) {
    const argument = call.arguments[index];
    const type = parameter.type;
    if (!argument || !type) continue;
    if (isTypeParameterReference(ts, type, typeParameter)) return { kind: "value", argument };
    const fn = ts.isFunctionTypeNode(type) && isTypeParameterReference(ts, type.type, typeParameter);
    const callback = fn ? functionOf(ctx, argument) : void 0;
    if (callback) return { kind: "return", fn: callback };
  }
  return void 0;
}

// src/inference/hook-calls.ts
var HOOK_MANAGER_FILE = "/dw/system/HookMgr.d.ts";
var CALL_HOOK = "callHook";
var scriptsByRequest = /* @__PURE__ */ new WeakMap();
var hookCallsByRequest = /* @__PURE__ */ new WeakMap();
function registeredScripts(ctx) {
  let scripts = scriptsByRequest.get(ctx);
  if (!scripts) {
    const index = /* @__PURE__ */ new Map();
    for (const { extensionPoint, script } of ctx.host.hookRegistrations?.(ctx.program) ?? []) {
      const file = ctx.program.getSourceFile(script);
      if (file) index.set(file, [...index.get(file) ?? [], extensionPoint]);
    }
    scripts = index;
    scriptsByRequest.set(ctx, scripts);
  }
  return scripts;
}
function reaches(pattern, extensionPoint) {
  return pattern.isPrefix ? extensionPoint.startsWith(pattern.text) : extensionPoint === pattern.text;
}
function stringValue(ctx, expr) {
  if (ctx.ts.isStringLiteralLike(expr)) return expr.text;
  const type = ctx.checker.getTypeAtLocation(expr);
  return type.isStringLiteral() ? type.value : void 0;
}
function literalPrefix(ctx, expr) {
  const { ts } = ctx;
  if (ts.isTemplateExpression(expr)) return expr.head.text || void 0;
  if (ts.isParenthesizedExpression(expr)) return literalPrefix(ctx, expr.expression);
  if (!ts.isBinaryExpression(expr) || expr.operatorToken.kind !== ts.SyntaxKind.PlusToken) return void 0;
  return stringValue(ctx, expr.left) || literalPrefix(ctx, expr.left);
}
function soleValue(ctx, expr) {
  const { ts } = ctx;
  const declaration = ts.isIdentifier(expr) ? valueDeclarationOf(ctx, expr) : void 0;
  if (!declaration || !ts.isVariableDeclaration(declaration) || !declaration.initializer) return void 0;
  return usageProfileOf(ctx, declaration).assignedValues.length === 0 ? declaration.initializer : void 0;
}
function extensionPointPattern(ctx, expr) {
  const value = soleValue(ctx, expr) ?? expr;
  const name = stringValue(ctx, expr) ?? stringValue(ctx, value);
  if (name !== void 0) return { text: name, isPrefix: false };
  const prefix = literalPrefix(ctx, value);
  return prefix ? { text: prefix, isPrefix: true } : void 0;
}
function isCallHookCall(ctx, call) {
  const { ts, checker } = ctx;
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== CALL_HOOK) return false;
  const declaration = checker.getSymbolAtLocation(callee.name)?.valueDeclaration;
  return declaration?.getSourceFile().fileName.endsWith(HOOK_MANAGER_FILE) === true;
}
function hookCallOf(ctx, call) {
  const [extensionPointArgument, functionNameArgument] = call.arguments;
  if (!functionNameArgument || !isCallHookCall(ctx, call)) return void 0;
  const extensionPoint = extensionPointPattern(ctx, extensionPointArgument);
  const functionName = stringValue(ctx, functionNameArgument);
  return extensionPoint && functionName ? { call, extensionPoint, functionName } : void 0;
}
function callHookName(ctx) {
  const { ts, program } = ctx;
  const file = program.getSourceFiles().find((sourceFile) => sourceFile.isDeclarationFile && sourceFile.fileName.endsWith(HOOK_MANAGER_FILE));
  for (const statement of file?.statements ?? []) {
    if (!ts.isClassDeclaration(statement)) continue;
    const member = statement.members.find((m) => m.name && ts.isIdentifier(m.name) && m.name.text === CALL_HOOK);
    if (member) return member.name;
  }
  return void 0;
}
function hookCallAt(ctx, reference) {
  const { ts } = ctx;
  const access = propertyAccessNamedBy(reference, ts);
  const call = access?.parent;
  return call && ts.isCallExpression(call) && call.expression === access ? hookCallOf(ctx, call) : void 0;
}
function hookCalls(ctx) {
  let calls = hookCallsByRequest.get(ctx);
  if (!calls) {
    const name = callHookName(ctx);
    const searchable = name !== void 0 && ctx.searchBudget > 0;
    if (searchable) ctx.searchBudget--;
    calls = searchable ? searchReferences(ctx, name).flatMap((reference) => hookCallAt(ctx, reference) ?? []) : [];
    hookCallsByRequest.set(ctx, calls);
  }
  return calls;
}
function moduleExportsType(ctx, file) {
  for (const statement of file.statements) {
    const exportsObject = exportsObjectWrittenBy(statement, ctx.ts);
    if (exportsObject) return ctx.checker.getTypeAtLocation(exportsObject);
  }
  return void 0;
}
function exportedFunctions(ctx, file, name) {
  const { ts, checker } = ctx;
  const exportsType = moduleExportsType(ctx, file);
  const members = exportsType ? checker.getPropertiesOfType(exportsType) : [];
  return members.filter((member) => name === void 0 || member.name === name).flatMap(
    (member) => checker.getTypeOfSymbolAtLocation(member, file).getCallSignatures().flatMap((signature) => {
      const fn = signature.getDeclaration();
      return fn && ts.isFunctionLike(fn) ? [{ name: member.name, fn }] : [];
    })
  );
}
function hookCallSites(ctx, fn) {
  const extensionPoints = registeredScripts(ctx).get(fn.getSourceFile());
  if (!extensionPoints) return [];
  const exported = exportedFunctions(ctx, fn.getSourceFile()).filter((entry) => entry.fn === fn);
  const names = new Set(exported.map((entry) => entry.name));
  if (names.size === 0) return [];
  const calls = hookCalls(ctx).filter(
    (hook) => names.has(hook.functionName) && extensionPoints.some((point) => reaches(hook.extensionPoint, point))
  );
  const sites = calls.slice(0, Math.max(0, Math.min(MAX_REFERENCES_PER_CALL, ctx.referenceBudget)));
  ctx.referenceBudget -= sites.length;
  return sites.map(({ call }) => ({ node: call, args: call.arguments.slice(2) }));
}
function hookImplementations(ctx, call) {
  const hook = hookCallOf(ctx, call);
  if (!hook) return [];
  return [...registeredScripts(ctx)].flatMap(
    ([file, extensionPoints]) => extensionPoints.some((point) => reaches(hook.extensionPoint, point)) ? exportedFunctions(ctx, file, hook.functionName).map((entry) => entry.fn) : []
  );
}

// src/inference/naming.ts
var ABBREVIATIONS = /* @__PURE__ */ new Map([
  ["pli", "productlineitem"],
  ["lineitem", "productlineitem"],
  ["paymentinstrument", "orderpaymentinstrument"],
  ["shippingaddress", "orderaddress"],
  ["billingaddress", "orderaddress"]
]);
var QUALIFIER_PREFIXES = ["api", "current", "default", "selected", "new"];
var tablesByCandidates = /* @__PURE__ */ new WeakMap();
function byLowercaseName(candidates) {
  const cached = tablesByCandidates.get(candidates);
  if (cached) return cached;
  const table = /* @__PURE__ */ new Map();
  for (const candidate of candidates) {
    const key = candidate.name.toLowerCase();
    const named = table.get(key);
    if (named) named.push(candidate);
    else table.set(key, [candidate]);
  }
  tablesByCandidates.set(candidates, table);
  return table;
}
function withAbbreviation(key) {
  const expanded = ABBREVIATIONS.get(key);
  return expanded ? [expanded, key] : [key];
}
function conventionalClassNames(identifier) {
  const words = identifier.split(/(?=[A-Z])/);
  const keys = words.flatMap((_, start) => withAbbreviation(words.slice(start).join("").toLowerCase()));
  const lower = identifier.toLowerCase();
  for (const prefix of QUALIFIER_PREFIXES) {
    if (lower.length > prefix.length && lower.startsWith(prefix))
      keys.push(...withAbbreviation(lower.slice(prefix.length)));
  }
  return keys;
}
function pickByName(identifier, candidates) {
  const byName = byLowercaseName(candidates);
  for (const key of conventionalClassNames(identifier)) {
    const named = byName.get(key);
    if (named?.length === 1) return named[0];
  }
  const lower = identifier.toLowerCase();
  if (identifier === lower) return void 0;
  const tails = [...byName].filter(([name]) => name.endsWith(lower)).flatMap(([, named]) => named);
  return tails.length === 1 ? tails[0] : void 0;
}

// src/inference/policy.ts
var NO_MEMBERS = /* @__PURE__ */ new Set();
function requiredMembers(profile) {
  if (profile.optionalMemberNames.size === 0) return profile.memberNames;
  return new Set([...profile.memberNames].filter((name) => !profile.optionalMemberNames.has(name)));
}
function normalizeCandidates(ctx, types) {
  return dedupeTypes(
    ctx,
    types.flatMap((type) => informativeParts(ctx, type))
  );
}
function classOf(ctx, type) {
  const { ts } = ctx;
  if (!(type.flags & ts.TypeFlags.Object)) return void 0;
  const objectType = type;
  const target = objectType.objectFlags & ts.ObjectFlags.Reference ? type.target : objectType;
  return target.objectFlags & ts.ObjectFlags.ClassOrInterface ? target : void 0;
}
function ancestorsOf(ctx, type) {
  const ancestors = [];
  const start = classOf(ctx, type);
  for (let queue = start ? [start] : []; queue.length > 0; ) {
    const current = queue.shift();
    for (const base of ctx.checker.getBaseTypes(current)) {
      const baseClass = classOf(ctx, base);
      if (baseClass && baseClass !== start && !ancestors.includes(baseClass)) {
        ancestors.push(baseClass);
        queue.push(baseClass);
      }
    }
  }
  return ancestors;
}
function isAncestorOf(ctx, ancestor, type) {
  const ancestorClass = classOf(ctx, ancestor);
  return ancestorClass !== void 0 && ancestorsOf(ctx, type).includes(ancestorClass);
}
function lineageOf(ctx, type) {
  const own = classOf(ctx, type);
  return [...own ? [own] : [], ...ancestorsOf(ctx, type)].filter(
    (lineageClass) => !UNINFORMATIVE_ANCESTORS.has(lineageClass.symbol?.name ?? "")
  );
}
function constrainingUses(ctx, profile) {
  return profile.contextualTypes.map((use) => informativeParts(ctx, use)).filter((parts) => parts.length > 0);
}
function fitsEveryUse(ctx, type, uses) {
  const { checker } = ctx;
  if (uses.length === 0 || typeof checker.isTypeAssignableTo !== "function") return true;
  const lineage = lineageOf(ctx, type);
  const fits = (use) => checker.isTypeAssignableTo(type, use) || lineageOf(ctx, use).some((useClass) => lineage.includes(useClass));
  return uses.every((alternatives) => alternatives.some(fits));
}
function isObjectLiteralType(ctx, type) {
  return ((type.getSymbol()?.flags ?? 0) & ctx.ts.SymbolFlags.ObjectLiteral) !== 0;
}
function withoutStandIns(ctx, types) {
  const { checker } = ctx;
  const classes = types.filter((type) => classOf(ctx, type) !== void 0);
  if (classes.length === 0) return [...types];
  const standsIn = (literal) => {
    const names = new Set(checker.getPropertiesOfType(literal).map((property) => property.name));
    return classes.some((candidateClass) => hasAllMembers(ctx, candidateClass, names));
  };
  return types.filter((type) => !isObjectLiteralType(ctx, type) || !standsIn(type));
}
function mostGeneral(ctx, types) {
  const candidateClasses = new Set(types.map((type) => classOf(ctx, type)));
  return types.filter((type) => !ancestorsOf(ctx, type).some((ancestor) => candidateClasses.has(ancestor)));
}
function closestCommonAncestor(ctx, types, memberNames) {
  const [first, ...rest] = types;
  const restAncestors = rest.map((type) => ancestorsOf(ctx, type));
  return ancestorsOf(ctx, first).find(
    (ancestor) => !UNINFORMATIVE_ANCESTORS.has(ancestor.symbol?.name ?? "") && restAncestors.every((ancestors) => ancestors.includes(ancestor)) && hasAllMembers(ctx, ancestor, memberNames)
  );
}
function genericClassOf(ctx, type) {
  const generic = classOf(ctx, type);
  return generic?.typeParameters?.length && !ctx.checker.isArrayType(type) ? generic : void 0;
}
function mergeInstantiations(ctx, types) {
  const instantiations = /* @__PURE__ */ new Map();
  for (const type of types) {
    const generic = genericClassOf(ctx, type);
    if (generic) instantiations.set(generic, (instantiations.get(generic) ?? 0) + 1);
  }
  const merged = types.map((type) => {
    const generic = genericClassOf(ctx, type);
    return generic && (instantiations.get(generic) ?? 0) > 1 ? generic : type;
  });
  return dedupeTypes(ctx, merged);
}
function limitUnion(ctx, types, memberNames = NO_MEMBERS) {
  const general = mostGeneral(ctx, withoutStandIns(ctx, types));
  if (general.length <= MAX_UNION_TYPES) return general;
  const merged = mostGeneral(ctx, mergeInstantiations(ctx, general));
  if (merged.length <= MAX_UNION_TYPES) return merged;
  const ancestor = closestCommonAncestor(ctx, merged, memberNames);
  return ancestor ? [ancestor] : [];
}
function mostSpecificUse(ctx, profile, required) {
  const uses = normalizeCandidates(ctx, profile.contextualTypes).filter((type) => hasAllMembers(ctx, type, required));
  const mostSpecific = uses.filter((type) => uses.every((other) => other === type || isAncestorOf(ctx, other, type)));
  return mostSpecific.length === 1 ? mostSpecific : [];
}
function resolveMatches(ctx, classes) {
  const bySymbol = /* @__PURE__ */ new Map();
  for (const ambientClass of classes) {
    const type = ambientClassType(ctx, ambientClass);
    const symbol = type?.getSymbol();
    if (type && symbol && !bySymbol.has(symbol)) bySymbol.set(symbol, { name: ambientClass.name, type });
  }
  return [...bySymbol.values()];
}
function fitsBuiltin(ctx, memberNames) {
  return builtinValueTypes(ctx).some((builtin) => hasAllMembers(ctx, builtin, memberNames));
}
function matchAmbientTypesByUsage(ctx, memberNames, identifierName) {
  if (memberNames.size === 0) return [];
  const classes = getAmbientClasses(ctx);
  const fitting = ambientClassesWithMembers(ctx, memberNames).filter(
    (ambientClass) => !GLOBAL_OBJECT_CLASSES.has(ambientClass.name)
  );
  const onlyWeakMembers = [...memberNames].every((name) => WEAK_USAGE_MEMBERS.has(name));
  if (fitting.length === 0 || onlyWeakMembers && fitting.length > 1) return [];
  const matches = resolveMatches(ctx, fitting);
  const denoted = identifierName ? pickByName(identifierName, classes) : void 0;
  const named = denoted ? matches.find((match) => match.name === denoted.name) : identifierName && pickByName(identifierName, matches);
  if (named) return [named.type];
  const thinSignature = memberNames.size < MIN_USAGE_SIGNATURE_MEMBERS;
  if (thinSignature && (denoted || matches.length > 1) || fitsBuiltin(ctx, memberNames)) return [];
  return limitUnion(
    ctx,
    matches.map((match) => match.type),
    memberNames
  );
}
function downcastOf(ctx, type, memberNames) {
  const own = classOf(ctx, type);
  if (!own || UNINFORMATIVE_ANCESTORS.has(own.symbol?.name ?? "")) return [];
  const fitting = ambientClassesWithMembers(ctx, memberNames);
  const subclasses = mostGeneral(
    ctx,
    resolveMatches(ctx, fitting).map((match) => match.type).filter((subclass) => isAncestorOf(ctx, type, subclass))
  );
  return subclasses.length > 1 ? [type] : subclasses;
}
function checkableMembers(ctx, required, candidates) {
  const declaredBy = (types, name) => types.some((type) => hasMember(ctx, type, name));
  const declared = (name) => declaredBy(candidates, name) || getAmbientClasses(ctx).some((ambientClass) => ambientClass.memberNames.has(name)) || declaredBy(builtinValueTypes(ctx), name);
  return new Set([...required].filter(declared));
}
function decideType(ctx, evidence, profile, name, fitUsage) {
  const guards = normalizeCandidates(ctx, profile.guardTypes);
  const guardKeys = new Set(guards.map((type) => typeDisplayString(ctx, type)));
  const candidates = normalizeCandidates(ctx, [...evidence, ...guards]);
  const required = requiredMembers(profile);
  const checkable = checkableMembers(ctx, required, candidates);
  const uses = constrainingUses(ctx, profile);
  const fit = (type) => {
    if (guardKeys.has(typeDisplayString(ctx, type))) return [type];
    const fitted = hasAllMembers(ctx, type, checkable) ? [type] : downcastOf(ctx, type, checkable);
    return fitted.filter((fittedType) => fitsEveryUse(ctx, fittedType, uses));
  };
  const fitting = fitUsage ? dedupeTypes(ctx, candidates.flatMap(fit)) : candidates;
  if (fitting.length > 0) return limitUnion(ctx, fitting, checkable);
  const used = mostSpecificUse(ctx, profile, required);
  if (used.length > 0) return used;
  return matchAmbientTypesByUsage(ctx, profile.memberNames, ctx.ts.isIdentifier(name) ? name.text : void 0);
}

// src/inference/core.ts
function resolveVariableTypes(ctx, decl, depth, chainHops) {
  if (hasExplicitVariableType(decl, ctx.ts)) return [];
  return withCycleGuard(ctx, decl, [], () => {
    const profile = usageProfileOf(ctx, decl);
    const initial = decl.initializer ? resolveInitializerTypes(ctx, decl.initializer, profile.pushedValues, depth, chainHops) : [];
    const evidence = [...initial, ...resolveValues(ctx, profile.assignedValues, depth, chainHops)];
    return decideType(ctx, evidence, profile, decl.name, false);
  });
}
function resolveInitializerTypes(ctx, initializer, pushedValues, depth, chainHops) {
  if (pushedValues.length === 0 || !ctx.ts.isArrayLiteralExpression(initializer)) {
    return resolveExpressionTypes(ctx, initializer, depth, chainHops);
  }
  return resolveArrayTypes(ctx, [...initializer.elements, ...pushedValues], depth, chainHops);
}
function nextHop(ctx, depth, chainHops) {
  return (value) => resolveExpressionTypes(ctx, value, depth, chainHops + 1);
}
function resolveValues(ctx, values, depth, chainHops) {
  return values.flatMap((value) => resolveExpressionTypes(ctx, value, depth, chainHops + 1));
}
function inferCallbackParameterTypes(ctx, fn, paramIndex, depth) {
  const call = fn.parent;
  if (!call || !ctx.ts.isCallExpression(call)) return [];
  const argIndex = call.arguments.indexOf(fn);
  const access = call.expression;
  const declared = ctx.ts.isPropertyAccessExpression(access) ? callbackParameterTypes(
    ctx,
    memberTypesOfReceiver(ctx, access.expression, access.name, depth, 0),
    call,
    argIndex,
    paramIndex
  ) : [];
  if (declared.length > 0) return declared;
  const invoked = invokedCallbackTypes(ctx, call, argIndex, paramIndex, depth);
  if (invoked.length > 0 || paramIndex !== 0 || !isElementFirstCallbackCall(ctx, call)) return invoked;
  return call.arguments.filter((arg) => arg !== fn).flatMap((arg) => resolveElementTypes(ctx, arg, depth, 0));
}
function invokedCallbackTypes(ctx, call, argIndex, paramIndex, depth) {
  const helper = depth < MAX_INFERENCE_DEPTH ? resolveCalleeDeclaration(ctx, call) : void 0;
  const { passed, forwarded } = helper ? callbackUses(ctx, helper, argIndex, paramIndex) : NO_CALLBACK_USES;
  if (!helper || passed.length === 0 && forwarded.length === 0) return [];
  const bindings = argumentBindings(ctx, helper, call.arguments, depth) ?? ctx.bindings;
  return withBindings(ctx, bindings, () => [
    ...passed.flatMap((value) => resolveExpressionTypes(ctx, value, depth + 1)),
    ...forwarded.flatMap((use) => invokedCallbackTypes(ctx, use.call, use.argIndex, paramIndex, depth + 1))
  ]);
}
function checkerTypeOf(ctx, expr) {
  const { ts, checker } = ctx;
  const type = checker.getTypeAtLocation(expr);
  if (expr.kind !== ts.SyntaxKind.ThisKeyword || !(type.flags & ts.TypeFlags.TypeParameter)) return type;
  return checker.getBaseConstraintOfType(type) ?? type;
}
function resolveExpressionTypes(ctx, expr, depth, chainHops = 0) {
  const { ts, checker } = ctx;
  const superAccess = traceSuperModuleAccess(ts, checker, expr);
  if (superAccess) return resolveSuperModuleTypes(ctx, superAccess, nextHop(ctx, depth, chainHops));
  const direct = informativeParts(ctx, checkerTypeOf(ctx, expr));
  const bound = ctx.bindings.size > 0 ? resolveBoundTypes(ctx, expr, direct, depth, chainHops) : void 0;
  if (bound) return bound;
  if (direct.length > 0) return direct;
  return chainHops < MAX_CHAIN_HOPS ? resolveFromParts(ctx, expr, depth, chainHops) : [];
}
function resolveBoundTypes(ctx, expr, declared, depth, chainHops) {
  const binding = boundArgument(ctx, expr);
  if (binding) {
    const types = argumentTypes(ctx, binding);
    if (narrows(ctx, declared, types)) return types;
    return withBindings(ctx, NO_BINDINGS, () => resolveExpressionTypes(ctx, expr, depth, chainHops));
  }
  if (chainHops >= MAX_CHAIN_HOPS || !declared.some((type) => hasAnyTypeArgument(ctx, type))) return void 0;
  const narrowed = resolveFromParts(ctx, expr, depth, chainHops);
  return narrows(ctx, declared, narrowed) ? narrowed : void 0;
}
function argumentTypes(ctx, binding) {
  binding.resolved ??= withBindings(
    ctx,
    binding.outer,
    () => limitUnion(ctx, normalizeCandidates(ctx, resolveExpressionTypes(ctx, binding.argument, binding.depth)))
  );
  return binding.resolved;
}
function resolveFromParts(ctx, expr, depth, chainHops) {
  const { ts } = ctx;
  if (ts.isCallExpression(expr)) return resolveCallResultTypes(ctx, expr, depth, chainHops);
  if (ts.isPropertyAccessExpression(expr)) return resolvePropertyTypes(ctx, expr, depth, chainHops);
  if (ts.isIdentifier(expr)) return resolveIdentifierTypes(ctx, expr, depth, chainHops);
  if (ts.isParenthesizedExpression(expr)) return resolveExpressionTypes(ctx, expr.expression, depth, chainHops);
  if (ts.isElementAccessExpression(expr)) return resolveElementAccessTypes(ctx, expr, depth, chainHops);
  if (ts.isArrayLiteralExpression(expr)) return resolveArrayTypes(ctx, expr.elements, depth, chainHops);
  if (ts.isConditionalExpression(expr)) {
    return resolveAlternatives(ctx, [expr.whenTrue, expr.whenFalse], depth, chainHops);
  }
  return ts.isBinaryExpression(expr) ? resolveLogicalTypes(ctx, expr, depth, chainHops) : [];
}
function resolveElementTypes(ctx, collection, depth, chainHops) {
  return resolveExpressionTypes(ctx, collection, depth, chainHops + 1).flatMap(
    (type) => elementTypeOf(ctx, type, collection) ?? []
  );
}
function resolveElementAccessTypes(ctx, expr, depth, chainHops) {
  const index = expr.argumentExpression;
  if (ctx.ts.isStringLiteralLike(index)) {
    return dedupeKnownTypes(ctx, memberTypesOfReceiver(ctx, expr.expression, index, depth, chainHops));
  }
  return dedupeTypes(ctx, resolveElementTypes(ctx, expr.expression, depth, chainHops));
}
function resolveArrayTypes(ctx, elements, depth, chainHops) {
  const { ts } = ctx;
  const elementTypes = elements.flatMap(
    (element) => ts.isSpreadElement(element) ? resolveElementTypes(ctx, element.expression, depth, chainHops) : resolveExpressionTypes(ctx, element, depth, chainHops + 1)
  );
  const array = arrayTypeOf(ctx, limitUnion(ctx, normalizeCandidates(ctx, elementTypes)));
  return array ? [array] : [];
}
function resolveAlternatives(ctx, alternatives, depth, chainHops) {
  return dedupeTypes(
    ctx,
    alternatives.flatMap((alternative) => resolveExpressionTypes(ctx, alternative, depth, chainHops + 1))
  );
}
function resolveLogicalTypes(ctx, expr, depth, chainHops) {
  const { SyntaxKind } = ctx.ts;
  switch (expr.operatorToken.kind) {
    case SyntaxKind.BarBarToken:
    case SyntaxKind.QuestionQuestionToken:
      return resolveAlternatives(ctx, [expr.left, expr.right], depth, chainHops);
    case SyntaxKind.AmpersandAmpersandToken:
      return resolveExpressionTypes(ctx, expr.right, depth, chainHops + 1);
    default:
      return [];
  }
}
function memberTypesOfReceiver(ctx, receiver, name, depth, chainHops) {
  const { ts, checker } = ctx;
  const memberName = name.text;
  const types = resolveExpressionTypes(ctx, receiver, depth, chainHops + 1).flatMap((receiverType) => {
    const member = getMemberOfType(checker, receiverType, memberName);
    return member ? memberTypes(ctx, member, name, depth, chainHops) : [];
  });
  if (types.length > 0) return types;
  const superAccess = traceSuperModuleAccess(ts, checker, receiver);
  if (superAccess) {
    return resolveSuperModuleMemberTypes(ctx, superAccess, memberName, nextHop(ctx, depth, chainHops));
  }
  const bound = checker.getSymbolAtLocation(name);
  if (bound) return memberTypes(ctx, bound, name, depth, chainHops);
  return resolveValues(ctx, localMemberValues(ctx, receiver, memberName), depth, chainHops);
}
function memberTypes(ctx, member, location, depth, chainHops) {
  const declared = ctx.checker.getTypeOfSymbolAtLocation(member, location);
  const declaration = member.valueDeclaration ?? member.declarations?.[0];
  if (informativeParts(ctx, declared).length > 0 || !declaration) return [declared];
  return withCycleGuard(
    ctx,
    declaration,
    [],
    () => resolveValues(ctx, memberValueExpressions(ctx, member), depth, chainHops)
  );
}
function signatureReturnTypes(ctx, methodType, depth) {
  const { ts, checker } = ctx;
  return methodType.getCallSignatures().flatMap((signature) => {
    const returnType = checker.getReturnTypeOfSignature(signature);
    if (!isAnyType(ts, returnType)) return [returnType];
    const declaration = signature.declaration;
    return declaration && ts.isFunctionLike(declaration) ? inferReturnType(ctx, declaration, depth + 1) : [];
  });
}
function calleeReturnTypes(ctx, fn, call, depth) {
  const general = inferReturnType(ctx, fn, depth + 1);
  if (general.length === 1 || hasExplicitReturnType(fn, ctx.ts)) return general;
  const bindings = argumentBindings(ctx, fn, call.arguments, depth);
  const specific = bindings ? withBindings(ctx, bindings, () => inferReturnType(ctx, fn, depth + 1)) : [];
  return specific.length > 0 ? specific : general;
}
function boundCallbackReturnTypes(ctx, { fn, args }, depth) {
  const bindings = argumentBindings(ctx, fn, args, depth) ?? ctx.bindings;
  return withBindings(ctx, bindings, () => inferReturnType(ctx, fn, depth + 1));
}
function resolveCallResultTypes(ctx, expr, depth, chainHops) {
  const callback = ctx.bindings.size > 0 ? boundCallback(ctx, expr) : void 0;
  if (callback) return boundCallbackReturnTypes(ctx, callback, depth);
  const calleeFn = resolveCalleeDeclaration(ctx, expr);
  const inferred = calleeFn ? calleeReturnTypes(ctx, calleeFn, expr, depth) : [];
  if (inferred.length > 0) return inferred;
  const hookResults = hookImplementations(ctx, expr).flatMap((hook) => inferReturnType(ctx, hook, depth + 1));
  if (hookResults.length > 0) return dedupeTypes(ctx, hookResults);
  const generic = genericResultSource(ctx, expr);
  if (generic) {
    return generic.kind === "return" ? inferReturnType(ctx, generic.fn, depth + 1) : resolveExpressionTypes(ctx, generic.argument, depth, chainHops + 1);
  }
  const callee = expr.expression;
  if (!ctx.ts.isPropertyAccessExpression(callee)) return [];
  return dedupeTypes(
    ctx,
    memberTypesOfReceiver(ctx, callee.expression, callee.name, depth, chainHops).flatMap(
      (methodType) => signatureReturnTypes(ctx, methodType, depth)
    )
  );
}
function resolvePropertyTypes(ctx, expr, depth, chainHops) {
  return dedupeKnownTypes(ctx, memberTypesOfReceiver(ctx, expr.expression, expr.name, depth, chainHops));
}
function resolveIdentifierTypes(ctx, expr, depth, chainHops) {
  const { ts } = ctx;
  const decl = valueDeclarationOf(ctx, expr);
  if (decl && ts.isParameter(decl)) {
    return inferParameterType(ctx, decl, holderOf(ctx, decl.parent) ? depth + 1 : depth);
  }
  if (decl && ts.isVariableDeclaration(decl)) return resolveVariableTypes(ctx, decl, depth, chainHops + 1);
  return [];
}
function parameterEvidence(ctx, fn, paramIndex, depth) {
  const holder = holderOf(ctx, fn);
  if (!holder) return inferCallbackParameterTypes(ctx, fn, paramIndex, depth);
  const { calls, handoffs } = collectCallSites(ctx, holder);
  const passed = [...calls, ...hookCallSites(ctx, fn)].flatMap((site) => {
    const arg = site.args[paramIndex];
    return arg ? argumentEvidence(ctx, arg, depth) : [];
  });
  return [...passed, ...handoffs.flatMap((handoff) => handedOffParameterTypes(ctx, handoff, paramIndex))];
}
function argumentEvidence(ctx, arg, depth) {
  const forwarded = forwardedParameter(ctx, arg);
  return forwarded ? inferParameterType(ctx, forwarded, depth) : resolveExpressionTypes(ctx, arg, depth);
}
function inferParameterType(ctx, param, depth = 0) {
  const { ts } = ctx;
  const fn = param.parent;
  if (hasExplicitParameterType(param, ts) || !ts.isFunctionLike(fn)) return [];
  return withInferenceGuards(ctx, param, depth, () => {
    const paramIndex = fn.parameters.indexOf(param);
    const contract = frameworkParameterTypes(ctx, fn, paramIndex);
    if (contract.length > 0) return contract;
    const evidence = parameterEvidence(ctx, fn, paramIndex, depth);
    return decideType(ctx, evidence, usageProfileOf(ctx, param), param.name, true);
  });
}
function inferReturnType(ctx, fn, depth = 0) {
  if (hasExplicitReturnType(fn, ctx.ts)) return [];
  return withInferenceGuards(ctx, fn, depth, () => {
    const types = collectReturnExpressions(fn, ctx.ts).flatMap((expr) => resolveExpressionTypes(ctx, expr, depth));
    return limitUnion(ctx, normalizeCandidates(ctx, types));
  });
}
function inferTypeForNode(ctx, node) {
  const { ts, checker } = ctx;
  if (!ts.isIdentifier(node)) return [];
  const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
  if (!decl) return [];
  if (ts.isParameter(decl)) return inferParameterType(ctx, decl);
  if (ts.isVariableDeclaration(decl)) return resolveVariableTypes(ctx, decl, 0, 0);
  if (ts.isFunctionLike(decl)) return inferReturnType(ctx, decl);
  return [];
}
function inferTypeForExpression(ctx, expr) {
  if (ctx.ts.isIdentifier(expr)) return inferTypeForNode(ctx, expr);
  return limitUnion(ctx, normalizeCandidates(ctx, resolveExpressionTypes(ctx, expr, 0)));
}

// src/inference/editor-hooks.ts
function createDisplayCache() {
  let byProgram = /* @__PURE__ */ new WeakMap();
  return {
    get(key, program, compute) {
      const entries = byProgram.get(program) ?? /* @__PURE__ */ new Map();
      byProgram.set(program, entries);
      if (entries.has(key)) return entries.get(key);
      const value = compute();
      if (entries.size >= MAX_DISPLAY_CACHE_ENTRIES) entries.clear();
      entries.set(key, value);
      return value;
    },
    clear() {
      byProgram = /* @__PURE__ */ new WeakMap();
    }
  };
}
function guarded(options, label, fallback, compute) {
  try {
    return compute();
  } catch (error) {
    if (error instanceof options.ts.OperationCanceledException) throw error;
    options.log(`usage-inference ${label} failed: ${error.message}`);
    return fallback;
  }
}
function openFile(env, fileName) {
  const program = env.languageService.getProgram();
  const sourceFile = program?.getSourceFile(fileName);
  return program && sourceFile ? { program, sourceFile, checker: program.getTypeChecker() } : void 0;
}
function isInferenceTarget(ts, checker, expr) {
  return isOpenForUsageInference(ts, checker.getTypeAtLocation(expr)) || !!traceSuperModuleAccess(ts, checker, expr);
}
function memberSymbol(ctx, access) {
  const symbols = new Set(
    inferTypeForExpression(ctx, access.expression).map((type) => getMemberOfType(ctx.checker, type, access.name.text))
  );
  const [symbol] = symbols;
  return symbols.size === 1 ? symbol : void 0;
}
function soleTypeSymbol(types) {
  return types.length === 1 ? types[0].getSymbol() : void 0;
}
function documentationOf(checker, symbol) {
  const documentation = symbol?.getDocumentationComment(checker) ?? [];
  const tags = symbol?.getJsDocTags(checker) ?? [];
  return {
    documentation: documentation.length > 0 ? documentation : void 0,
    tags: tags.length > 0 ? tags : void 0
  };
}
function inferHover(env, file, node) {
  const ctx = contextForProgram(env.ts, file.program, env);
  const access = propertyAccessNamedBy(node, env.ts);
  const types = access ? inferTypeForExpression(ctx, access) : inferTypeForNode(ctx, node);
  if (types.length === 0) return void 0;
  const symbol = access ? memberSymbol(ctx, access) : soleTypeSymbol(types);
  return { description: describeTypes(ctx, types), ...documentationOf(ctx.checker, symbol) };
}
var OPEN_TYPE_TEXTS = /* @__PURE__ */ new Set(["any", "object", "Object"]);
function openTypeTailLength(parts) {
  const last = parts[parts.length - 1];
  if (!last) return 0;
  if (OPEN_TYPE_TEXTS.has(last.text) && last.kind !== "text") return 1;
  return last.text === "}" && parts[parts.length - 2]?.text === "{" ? 2 : 0;
}
function replaceOpenTypeTail(parts, description) {
  const tail = openTypeTailLength(parts ?? []);
  if (!parts || tail === 0) return parts;
  return [...parts.slice(0, -tail), { kind: "text", text: description }];
}
function withHoverInference(original, inferred) {
  const note = { kind: "text", text: `

Inferred from usage: ${inferred.description}` };
  return {
    ...original,
    displayParts: replaceOpenTypeTail(original.displayParts, inferred.description),
    documentation: [...inferred.documentation ?? [], ...original.documentation ?? [], note],
    tags: inferred.tags ? [...inferred.tags] : original.tags
  };
}
function decorateQuickInfo(env, cache, fileName, position, original) {
  const { ts } = env;
  const file = openFile(env, fileName);
  const node = file && getNodeAtPosition(file.sourceFile, ts, position);
  if (!file || !node || !ts.isIdentifier(node) || !isInferenceTarget(ts, file.checker, node)) return original;
  const key = `hover:${fileName}:${node.getStart(file.sourceFile)}`;
  const inferred = cache.get(key, file.program, () => inferHover(env, file, node));
  return inferred ? withHoverInference(original, inferred) : original;
}
function inferMemberEntries(env, file, receiver, position) {
  const ctx = contextForProgram(env.ts, file.program, env, position);
  const augmented = collectSuperModuleAugmentedMembers(ctx, receiver).map(
    (member) => inferredCompletionEntry(env.ts, member.name, member.isMethod)
  );
  return [...typesToCompletionEntries(env.ts, ctx.checker, inferTypeForExpression(ctx, receiver)), ...augmented];
}
function mergeCompletions(original, inferred) {
  const seen = new Set((original?.entries ?? []).map((entry) => entry.name));
  const added = [];
  for (const entry of inferred) {
    if (seen.has(entry.name)) continue;
    seen.add(entry.name);
    added.push(entry);
  }
  if (added.length === 0) return original;
  if (original) return { ...original, entries: [...original.entries, ...added] };
  return { isGlobalCompletion: false, isMemberCompletion: true, isNewIdentifierLocation: false, entries: added };
}
function decorateCompletions(env, cache, fileName, position, original) {
  const file = openFile(env, fileName);
  const access = file && memberCompletionAccess(file.sourceFile, env.ts, position);
  if (!file || !access || !isInferenceTarget(env.ts, file.checker, access.expression)) return original;
  const receiver = access.expression;
  const key = `completions:${fileName}:${receiver.getStart(file.sourceFile)}-${receiver.getEnd()}`;
  return mergeCompletions(
    original,
    cache.get(key, file.program, () => inferMemberEntries(env, file, receiver, position))
  );
}
function createUsageInferenceHooks(host) {
  const hoverCache = createDisplayCache();
  const completionCache = createDisplayCache();
  const registrationCache = createDisplayCache();
  const readRegistrations = host.hookRegistrations;
  const options = {
    ...host,
    hookRegistrations: readRegistrations && ((program) => registrationCache.get("hooks", program, () => readRegistrations(program)))
  };
  return {
    decorateQuickInfo(fileName, position, original) {
      if (!original) return original;
      return guarded(
        options,
        "hover",
        original,
        () => decorateQuickInfo(options, hoverCache, fileName, position, original)
      );
    },
    decorateCompletions(fileName, position, original) {
      return guarded(
        options,
        "completions",
        original,
        () => decorateCompletions(options, completionCache, fileName, position, original)
      );
    },
    reset() {
      hoverCache.clear();
      completionCache.clear();
      registrationCache.clear();
    }
  };
}

// src/resolver/constants.ts
var PLUGIN_NAME = "@salesforce/b2c-script-types";
var SFRA_AMBIENT_MODULES = /* @__PURE__ */ new Set([
  "server",
  "server/server",
  "server/middleware",
  "server/render",
  "server/route",
  "server/request",
  "server/response",
  "server/queryString",
  "server/forms",
  "server/forms/forms"
]);
var BASE_CARTRIDGE_RANK2 = {
  app_storefront_base: 1,
  modules: 2
};
var DISCOVERY_IGNORE = /* @__PURE__ */ new Set(["node_modules", ".git", "dist", "build", "coverage", ".cache", "tmp", "temp"]);
var DISCOVERY_MAX_DEPTH = 8;
var MAX_JSON_BYTES = 1024 * 1024;

// src/resolver/cartridge-discovery.ts
var import_node_fs = require("node:fs");
var import_node_path2 = __toESM(require("node:path"));
function statSize(filePath) {
  try {
    return (0, import_node_fs.statSync)(filePath).size;
  } catch {
    return 0;
  }
}
function readJsonFile(ts, filePath) {
  try {
    if (statSize(filePath) > MAX_JSON_BYTES) return void 0;
    const content = ts.sys.readFile(filePath);
    if (content === void 0 || content.length > MAX_JSON_BYTES) return void 0;
    return JSON.parse(content);
  } catch {
    return void 0;
  }
}
function discoverCartridgesOnDisk(ts, projectRoot, fileExists) {
  const found = [];
  const stack = [{ dir: projectRoot, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop();
    if (fileExists(import_node_path2.default.join(dir, ".project"))) {
      found.push({ name: import_node_path2.default.basename(dir), src: dir });
      continue;
    }
    if (depth >= DISCOVERY_MAX_DEPTH) continue;
    let subdirs = [];
    try {
      subdirs = ts.sys.getDirectories(dir);
    } catch {
      subdirs = [];
    }
    for (const sub of subdirs) {
      if (DISCOVERY_IGNORE.has(sub)) continue;
      stack.push({ dir: import_node_path2.default.join(dir, sub), depth: depth + 1 });
    }
  }
  found.sort((a, b) => a.src.localeCompare(b.src));
  return found;
}
function readDwJsonCartridges(ts, projectRoot, fileExists) {
  const dwJsonPath = import_node_path2.default.join(projectRoot, "dw.json");
  if (!fileExists(dwJsonPath)) return void 0;
  const parsed = readJsonFile(ts, dwJsonPath);
  const value = parsed?.cartridges;
  if (typeof value === "string") {
    return value.split(/[,:]/).map((s) => s.trim()).filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value.filter((s) => typeof s === "string" && s.length > 0);
  }
  return void 0;
}
function namedFirst(discovered, configured) {
  const byName = new Map(discovered.map((c) => [c.name, c]));
  const named = [...new Set(configured)].flatMap((name) => byName.get(name) ?? []);
  const namedNames = new Set(named.map((c) => c.name));
  return [...named, ...discovered.filter((c) => !namedNames.has(c.name))];
}
function baseCartridgesLast(discovered) {
  const rankOf = (name) => Object.prototype.hasOwnProperty.call(BASE_CARTRIDGE_RANK2, name) ? BASE_CARTRIDGE_RANK2[name] : 0;
  return [...discovered].sort((a, b) => rankOf(a.name) - rankOf(b.name));
}
function orderCartridges2(discovered, configured) {
  return configured && configured.length > 0 ? namedFirst(discovered, configured) : baseCartridgesLast(discovered);
}
function parseDeclareModuleRanges(content) {
  const ranges = [];
  const re = /declare module ['"]([^'"]+)['"]\s*\{/g;
  let m;
  while ((m = re.exec(content)) !== null) {
    const start = m.index;
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < content.length && depth > 0) {
      const ch = content[i];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      i++;
    }
    ranges.push({ start, end: i, module: m[1] });
  }
  return ranges;
}

// src/resolver/hook-registry.ts
var import_node_path3 = __toESM(require("node:path"));
var SCRIPT_EXTENSIONS2 = ["", ".js", ".ds"];
function readJson(deps, fileName) {
  try {
    const text = deps.readFile(fileName);
    return text === void 0 ? void 0 : JSON.parse(text);
  } catch {
    return void 0;
  }
}
function stringField(value, key) {
  const field = value !== null && typeof value === "object" ? value[key] : void 0;
  return typeof field === "string" && field.length > 0 ? field : void 0;
}
function containedPath(deps, cartridge, dir, relative) {
  const candidate = import_node_path3.default.posix.join(dir, relative.replace(/\\/g, "/"));
  return deps.isWithinRoot(candidate, cartridge.root) ? candidate : void 0;
}
function resolveScript(deps, cartridge, dir, script) {
  const base = containedPath(deps, cartridge, dir, script);
  if (base === void 0) return void 0;
  return SCRIPT_EXTENSIONS2.map((ext) => base + ext).find((candidate) => deps.fileExists(candidate));
}
function hooksFileOf(deps, cartridge) {
  const hooksPath = stringField(readJson(deps, cartridge.rawRoot + "package.json"), "hooks");
  return hooksPath === void 0 ? void 0 : containedPath(deps, cartridge, cartridge.rawRoot, hooksPath);
}
function cartridgeRegistrations(deps, cartridge) {
  const hooksFile = hooksFileOf(deps, cartridge);
  const hooks = hooksFile === void 0 ? void 0 : readJson(deps, hooksFile);
  const entries = hooks !== null && typeof hooks === "object" ? hooks.hooks : void 0;
  if (hooksFile === void 0 || !Array.isArray(entries)) return [];
  const hooksDir = import_node_path3.default.posix.dirname(hooksFile);
  return entries.flatMap((entry) => {
    const extensionPoint = stringField(entry, "name");
    const script = stringField(entry, "script");
    const resolved = extensionPoint && script ? resolveScript(deps, cartridge, hooksDir, script) : void 0;
    return extensionPoint && resolved ? [{ extensionPoint, script: resolved }] : [];
  });
}
function readHookRegistrations(cartridges, deps) {
  return cartridges.flatMap((cartridge) => cartridgeRegistrations(deps, cartridge));
}

// src/resolver/module-resolution.ts
var import_node_path4 = __toESM(require("node:path"));
function createPathContainment(ts, caseSensitive) {
  const normalize = (p) => {
    const slashed = p.replace(/\\/g, "/");
    return caseSensitive ? slashed : slashed.toLowerCase();
  };
  const canonicalPath = (p) => {
    let real = p;
    try {
      if (ts.sys.realpath) real = ts.sys.realpath(p);
    } catch {
    }
    return normalize(import_node_path4.default.resolve(real));
  };
  const isWithinRoot = (candidate, rootDir) => {
    const root = canonicalPath(rootDir);
    const resolved = canonicalPath(candidate);
    return (resolved + "/").startsWith(root.endsWith("/") ? root : root + "/");
  };
  return { normalize, isWithinRoot };
}
function ownerCartridge(cartridges, normalize, containingFile) {
  const f = normalize(containingFile);
  return cartridges.find((c) => f.startsWith(c.root));
}

// src/index.ts
var TYPES_DIR = import_node_path5.default.resolve(__dirname, "..", "types").replace(/\\/g, "/");
var GLOBAL_DTS = import_node_path5.default.join(TYPES_DIR, "global.d.ts").replace(/\\/g, "/");
var SFRA_SERVER_DTS = import_node_path5.default.join(TYPES_DIR, "sfra", "server.d.ts").replace(/\\/g, "/");
function sameFileNames(a, b) {
  return a.length === b.length && a.every((name, i) => name === b[i]);
}
function init({ typescript: ts }) {
  let cartridges = [];
  let enabled = true;
  let autoDiscoverEnabled = true;
  let inferUsageEnabled = false;
  let cartridgesFromHost = false;
  let extraTypeFiles = [];
  const usageInferenceResets = /* @__PURE__ */ new Set();
  const projects = /* @__PURE__ */ new Set();
  const caseSensitive = ts.sys.useCaseSensitiveFileNames;
  const { normalize, isWithinRoot } = createPathContainment(ts, caseSensitive);
  const setCartridges = (list) => {
    cartridges = list.map(({ name, src }) => {
      const n = normalize(src);
      const raw = src.replace(/\\/g, "/");
      return {
        name,
        root: n.endsWith("/") ? n : n + "/",
        rawRoot: raw.endsWith("/") ? raw : raw + "/"
      };
    });
  };
  const applyConfig = (config) => {
    const c = config ?? {};
    enabled = c.enabled !== false;
    autoDiscoverEnabled = c.autoDiscover !== false;
    inferUsageEnabled = c.inferUsage === true;
    if (c.extraTypeFiles !== void 0) {
      extraTypeFiles = Array.isArray(c.extraTypeFiles) ? c.extraTypeFiles.filter((p) => typeof p === "string" && p.length > 0).map((p) => p.replace(/\\/g, "/")) : [];
    }
    const cartridgesFieldPresent = c.cartridges !== void 0 || c.cartridgeRoots !== void 0;
    if (!cartridgesFieldPresent) return;
    const list = Array.isArray(c.cartridges) ? c.cartridges.filter((x) => Boolean(x?.name) && Boolean(x?.src)).map((x) => ({ name: x.name, src: x.src })) : Array.isArray(c.cartridgeRoots) ? c.cartridgeRoots.filter((p) => typeof p === "string" && p.length > 0).map((p) => ({ name: import_node_path5.default.basename(p), src: p })) : [];
    cartridgesFromHost = list.length > 0;
    setCartridges(list);
  };
  const fileExists = (p) => {
    try {
      return ts.sys.fileExists(p);
    } catch {
      return false;
    }
  };
  const ownerCartridge2 = (containingFile) => ownerCartridge(cartridges, normalize, containingFile);
  const isCartridgeFile = (filePath) => {
    if (!enabled || cartridges.length === 0) return false;
    return ownerCartridge2(filePath) !== void 0;
  };
  const resolveDwModule = (moduleName) => {
    if (moduleName.startsWith("dw/")) {
      const resolved = import_node_path5.default.join(TYPES_DIR, moduleName + ".d.ts").replace(/\\/g, "/");
      if (!isWithinRoot(resolved, TYPES_DIR)) return void 0;
      return resolved;
    }
    return void 0;
  };
  const needsAutoDiscovery = () => enabled && autoDiscoverEnabled && !cartridgesFromHost && cartridges.length === 0;
  const autoDiscoverCartridges = (projectRoot, log) => {
    if (!projectRoot) return;
    try {
      const discovered = discoverCartridgesOnDisk(ts, projectRoot, fileExists);
      const configured = readDwJsonCartridges(ts, projectRoot, fileExists);
      setCartridges(orderCartridges2(discovered, configured));
      log(
        `auto-discovered ${cartridges.length} cartridge(s) from ${projectRoot}` + (configured ? ` (ordered by dw.json cartridges)` : "")
      );
    } catch (e) {
      log(`auto-discovery failed: ${e.message}`);
    }
  };
  const missingAmbientDeclarations = (list) => {
    const present = new Set(list.map((f) => normalize(f)));
    const wanted = [GLOBAL_DTS, ...extraTypeFiles];
    if (cartridges.some((c) => c.name === "modules")) wanted.push(SFRA_SERVER_DTS);
    const additions = [];
    for (const dts of wanted) {
      if (fileExists(dts) && !present.has(normalize(dts))) {
        additions.push(dts);
        present.add(normalize(dts));
      }
    }
    return additions;
  };
  let sfraDtsRanges;
  const sfraModuleAtOffset = (offset) => {
    if (!sfraDtsRanges) {
      const content = fileExists(SFRA_SERVER_DTS) ? ts.sys.readFile(SFRA_SERVER_DTS) : void 0;
      sfraDtsRanges = content ? parseDeclareModuleRanges(content) : [];
    }
    for (const r of sfraDtsRanges) {
      if (offset >= r.start && offset <= r.end) return r.module;
    }
    return void 0;
  };
  function create(info) {
    const log = (msg) => info.project.projectService.logger.info(`[${PLUGIN_NAME}] ${msg}`);
    applyConfig(info.config);
    if (needsAutoDiscovery()) autoDiscoverCartridges(info.project.getCurrentDirectory(), log);
    const host = info.languageServiceHost;
    const hostFileExists = (p) => {
      try {
        return host.fileExists ? host.fileExists(p) : ts.sys.fileExists(p);
      } catch {
        return false;
      }
    };
    const hostReadFile = (p) => {
      try {
        return host.readFile ? host.readFile(p) : ts.sys.readFile(p);
      } catch {
        return void 0;
      }
    };
    const hostFsHost = {
      fileExists: hostFileExists,
      // The resolver only reads a `modules` package's package.json (for its
      // `main`): project content, so refuse an oversized one outright.
      readFile(p) {
        const content = hostReadFile(p);
        return content !== void 0 && content.length <= MAX_JSON_BYTES ? content : void 0;
      },
      getDirectories(p) {
        try {
          return host.getDirectories ? host.getDirectories(p) : ts.sys.getDirectories(p);
        } catch {
          return [];
        }
      },
      useCaseSensitiveFileNames: caseSensitive
    };
    let resolverFor;
    const cartridgeResolver = () => {
      if (resolverFor?.cartridges !== cartridges) {
        const locations = cartridges.map((c) => ({ name: c.name, src: c.rawRoot }));
        resolverFor = { cartridges, resolver: new CartridgeResolver(locations, hostFsHost) };
      }
      return resolverFor.resolver;
    };
    const resolveCartridgeRequire = (moduleName, containingFile) => {
      const found = cartridgeResolver().resolveRequire(moduleName, containingFile, {
        relative: false,
        modulesExclude: SFRA_AMBIENT_MODULES
      });
      if (!found) return void 0;
      const root = cartridges.find((c) => c.name === found.cartridge)?.root;
      return root && isWithinRoot(found.path, root) ? found.path : void 0;
    };
    const resolveSuperModulePath = (containingFile) => {
      const owner = ownerCartridge2(containingFile);
      if (!owner) return void 0;
      const rawSubpath = containingFile.replace(/\\/g, "/").slice(owner.root.length);
      for (let i = cartridges.indexOf(owner) + 1; i < cartridges.length; i++) {
        const candidate = cartridges[i].rawRoot + rawSubpath;
        if (hostFileExists(candidate) && isWithinRoot(candidate, cartridges[i].root)) return candidate;
      }
      return void 0;
    };
    const hookRegistrations = () => readHookRegistrations(cartridges, {
      readFile: hostReadFile,
      fileExists: hostFileExists,
      isWithinRoot
    });
    const origGetScriptFileNames = host.getScriptFileNames.bind(host);
    const withAmbientDeclarations = (list) => {
      if (!list.some((f) => isCartridgeFile(f))) return list;
      const additions = missingAmbientDeclarations(list);
      return additions.length > 0 ? [...list, ...additions] : list;
    };
    let lastFileNames;
    host.getScriptFileNames = () => {
      const list = origGetScriptFileNames();
      const last = lastFileNames;
      if (last?.cartridges === cartridges && last.extraTypeFiles === extraTypeFiles && last.enabled === enabled && sameFileNames(last.list, list)) {
        return last.result;
      }
      const result = withAmbientDeclarations(list);
      lastFileNames = { list, cartridges, extraTypeFiles, enabled, result };
      return result;
    };
    const resolveOne = (text, containingFile) => {
      const dw = resolveDwModule(text);
      if (dw && fileExists(dw)) {
        return { resolvedFileName: dw, extension: ts.Extension.Dts, isExternalLibraryImport: true };
      }
      const local = resolveCartridgeRequire(text, containingFile);
      if (!local) return void 0;
      return {
        resolvedFileName: local,
        extension: local.endsWith(".json") ? ts.Extension.Json : ts.Extension.Js,
        isExternalLibraryImport: false
      };
    };
    const origGetScriptKind = host.getScriptKind?.bind(host);
    host.getScriptKind = (fileName) => {
      if (enabled && fileName.endsWith(".ds")) return ts.ScriptKind.JS;
      return origGetScriptKind ? origGetScriptKind(fileName) : ts.ScriptKind.Unknown;
    };
    const origResolveModuleNameLiterals = host.resolveModuleNameLiterals?.bind(host);
    if (origResolveModuleNameLiterals) {
      host.resolveModuleNameLiterals = (moduleLiterals, containingFile, redirectedReference, options, containingSourceFile, reusedNames) => {
        const original = origResolveModuleNameLiterals(
          moduleLiterals,
          containingFile,
          redirectedReference,
          options,
          containingSourceFile,
          reusedNames
        );
        if (!isCartridgeFile(containingFile)) return original;
        return original.map((res, i) => {
          if (res.resolvedModule) return res;
          const resolved = resolveOne(moduleLiterals[i].text, containingFile);
          if (!resolved) return res;
          return {
            resolvedModule: { ...resolved, packageId: void 0 }
          };
        });
      };
    }
    const origResolveModuleNames = host.resolveModuleNames?.bind(host);
    if (origResolveModuleNames) {
      host.resolveModuleNames = (moduleNames, containingFile, reusedNames, redirectedReference, options, containingSourceFile) => {
        const original = origResolveModuleNames(
          moduleNames,
          containingFile,
          reusedNames,
          redirectedReference,
          options,
          containingSourceFile
        );
        if (!isCartridgeFile(containingFile)) return original;
        return original.map((res, i) => {
          if (res) return res;
          const resolved = resolveOne(moduleNames[i], containingFile);
          return resolved ? resolved : res;
        });
      };
    }
    const proxy = /* @__PURE__ */ Object.create(null);
    for (const k of Object.keys(info.languageService)) {
      const fn = info.languageService[k];
      proxy[k] = (...args) => fn.apply(info.languageService, args);
    }
    const remapDefinition = (def) => {
      if (cartridges.length === 0) return def;
      if (normalize(def.fileName) !== normalize(SFRA_SERVER_DTS)) return def;
      const modulesCart = cartridges.find((c) => c.name === "modules");
      if (!modulesCart) return def;
      const moduleName = sfraModuleAtOffset(def.textSpan.start);
      if (!moduleName) return def;
      const candidates = [modulesCart.rawRoot + moduleName + ".js", modulesCart.rawRoot + moduleName + "/index.js"];
      for (const candidate of candidates) {
        if (fileExists(candidate)) {
          return { ...def, fileName: candidate, textSpan: { start: 0, length: 0 } };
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
      return { ...result, definitions: result.definitions.map(remapDefinition) };
    };
    proxy.getTypeDefinitionAtPosition = (fileName, position) => {
      const result = info.languageService.getTypeDefinitionAtPosition(fileName, position);
      return result?.map(remapDefinition);
    };
    proxy.getImplementationAtPosition = (fileName, position) => {
      const result = info.languageService.getImplementationAtPosition(fileName, position);
      return result?.map(remapDefinition);
    };
    const usageInference = createUsageInferenceHooks({
      ts,
      languageService: info.languageService,
      resolveSuperModulePath,
      hookRegistrations,
      // The project's own token: tsserver flags it when the editor cancels
      // the request this hover or completion belongs to.
      isCancellationRequested: () => host.getCancellationToken?.().isCancellationRequested() ?? false,
      log
    });
    usageInferenceResets.add(usageInference.reset);
    const inferenceActive = (fileName) => inferUsageEnabled && isCartridgeFile(fileName);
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
      `plugin initialized (cartridges=${cartridges.length}, extraTypeFiles=${extraTypeFiles.length}, enabled=${enabled})`
    );
    return proxy;
  }
  function onConfigurationChanged(config) {
    applyConfig(config);
    for (const reset of usageInferenceResets) reset();
    for (const project of projects) {
      try {
        if (project.isClosed()) {
          projects.delete(project);
          continue;
        }
        project.markAsDirty?.();
        project.refreshDiagnostics();
      } catch {
      }
    }
  }
  return { create, onConfigurationChanged };
}
module.exports = init;
