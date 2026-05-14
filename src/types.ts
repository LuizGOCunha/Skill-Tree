import type { Node, Edge } from '@xyflow/react';

export type NodeTier = 'root' | 'keystone' | 'notable' | 'small';
export type EdgeKind = 'connection' | 'affinity';

export interface SkillData extends Record<string, unknown> {
  title: string;
  description: string;
  tier: NodeTier;
}

export interface SkillEdgeData extends Record<string, unknown> {
  kind: EdgeKind;
}

export type SkillNode = Node<SkillData, 'skill'>;
export type SkillEdge = Edge<SkillEdgeData, 'skill'>;
