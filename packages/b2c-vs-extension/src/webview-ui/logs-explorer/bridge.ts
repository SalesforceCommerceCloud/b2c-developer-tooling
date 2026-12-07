/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Typed bridge between the Logs Explorer webview and the extension host.
import {useEffect, useRef} from 'react';
import type {ExplorerSearchForm, FromHostMessage, ToHostMessage} from './protocol.js';

interface VsCodeApi {
  getState(): unknown;
  postMessage(message: unknown): void;
  setState(state: unknown): void;
}

declare global {
  interface Window {
    acquireVsCodeApi?: () => VsCodeApi;
  }
}

let cached: VsCodeApi | undefined;

function vscode(): VsCodeApi {
  if (!cached) {
    cached = window.acquireVsCodeApi?.() ?? {postMessage: () => {}, getState: () => undefined, setState: () => {}};
  }
  return cached;
}

export function postToHost(message: ToHostMessage): void {
  vscode().postMessage(message);
}

/** The search form saved across webview reloads. */
export function savedForm(): ExplorerSearchForm | undefined {
  const state = vscode().getState() as {form?: ExplorerSearchForm} | undefined;
  return state?.form;
}

export function saveForm(form: ExplorerSearchForm): void {
  vscode().setState({form});
}

export function useHostMessages(handler: (message: FromHostMessage) => void): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const onMessage = (event: MessageEvent<FromHostMessage>) => ref.current(event.data);
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
}
