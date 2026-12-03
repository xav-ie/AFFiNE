import { WorkspaceService } from '@affine/core/modules/workspace';
import { createIdentifier } from '@blocksuite/affine/global/di';
import { type ReadonlySignal, signal } from '@preact/signals-core';
import type { FrameworkProvider } from '@toeverything/infra';

/**
 * Tells relation properties whether a doc they read from has finished
 * loading, and raises the sync priority of docs they are waiting on.
 */
export interface RelationDocLoader {
  /** True once the doc is loaded from local storage and synced. */
  settled$(docId: string): ReadonlySignal<boolean>;
  prioritize(docId: string): void;
}

export const RelationDocLoaderIdentifier = createIdentifier<RelationDocLoader>(
  'x-relation-doc-loader'
);

const PRIORITY = 10;

/**
 * Backed by the workspace engine's doc frontend. Docs stay subscribed and
 * prioritised for the session, like the docs they belong to stay connected.
 */
export function createRelationDocLoader(
  framework: FrameworkProvider
): RelationDocLoader {
  const settled = new Map<string, ReadonlySignal<boolean>>();
  const prioritized = new Set<string>();
  const docFrontend = () =>
    framework.get(WorkspaceService).workspace.engine.doc;

  return {
    settled$(docId) {
      let state = settled.get(docId);
      if (!state) {
        const value = signal(false);
        docFrontend()
          .docState$(docId)
          .subscribe(docState => {
            value.value = docState.ready && docState.synced;
          });
        state = value;
        settled.set(docId, state);
      }
      return state;
    },
    prioritize(docId) {
      if (prioritized.has(docId)) {
        return;
      }
      prioritized.add(docId);
      docFrontend().addPriority(docId, PRIORITY);
    },
  };
}
