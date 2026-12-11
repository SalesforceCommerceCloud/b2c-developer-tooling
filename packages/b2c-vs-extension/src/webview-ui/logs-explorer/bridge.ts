/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
// Typed bridge between the Logs Explorer webview and the extension host.
import {useEffect, useRef} from 'react';
import type {ExplorerMetricCategory, ExplorerSearchForm, FromHostMessage, ToHostMessage} from './protocol.js';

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
  vscode().setState({...(vscode().getState() as object | undefined), form});
}

/** Chart choices kept across webview reloads. */
export interface ExplorerView {
  category?: ExplorerMetricCategory;
  events?: boolean;
  /** Metrics ticked per category; unset until the person changes them. */
  lanes?: Partial<Record<ExplorerMetricCategory, string[]>>;
  metrics?: boolean;
  /** Include finished platform jobs among the events. */
  systemJobs?: boolean;
}

export function savedView(): ExplorerView {
  return (vscode().getState() as {view?: ExplorerView} | undefined)?.view ?? {};
}

export function saveView(view: ExplorerView): void {
  vscode().setState({...(vscode().getState() as object | undefined), view});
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
