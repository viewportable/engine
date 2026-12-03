import { createHash } from 'node:crypto';
import type { LayoutNode } from '../types.js';
import { crossVersionNodeKey, type NodeKeyResolver } from './node-match.js';

// Hash the final semantic key, not individual attributes, to retain matcher normalization.
export const redactedNodeKey: NodeKeyResolver = (node, nodesByIndex) => {
  const identity = crossVersionNodeKey(node, nodesByIndex);
  if (!identity) return null;
  const digest = createHash('sha256').update(identity.key).digest('hex');
  return { key: 'sha256:' + digest, quality: identity.quality };
};

export function redactedNodeKeyForIndex(index: number, nodes: Map<number, LayoutNode>) {
  const node = nodes.get(index);
  if (!node) throw new Error('Missing node for baseline semantic identity');
  const key = redactedNodeKey(node, nodes);
  if (!key) throw new Error('Missing baseline semantic identity');
  return key;
}
