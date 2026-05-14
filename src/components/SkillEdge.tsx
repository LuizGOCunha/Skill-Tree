import { memo } from 'react';
import { BaseEdge, getBezierPath, type EdgeProps } from '@xyflow/react';
import type { SkillEdge } from '../types';

function SkillEdgeInner({
  id,
  sourceX, sourceY,
  targetX, targetY,
  sourcePosition, targetPosition,
  data,
  selected,
}: EdgeProps<SkillEdge>) {
  const [edgePath] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const isAffinity = data?.kind === 'affinity';

  return (
    <BaseEdge
      id={id}
      path={edgePath}
      style={{
        stroke: selected ? '#4a9eff' : isAffinity ? '#3a8fb5' : '#9a7530',
        strokeWidth: isAffinity ? 1.5 : 2,
        strokeDasharray: isAffinity ? '8 5' : undefined,
        filter: `drop-shadow(0 0 ${selected ? '6px rgba(74,158,255,0.85)' : isAffinity ? '4px rgba(58,143,181,0.55)' : '4px rgba(154,117,48,0.5)'})`,
        opacity: selected ? 1 : 0.65,
        transition: 'opacity 0.2s, stroke 0.2s, filter 0.2s',
      }}
      interactionWidth={20}
    />
  );
}

export const SkillEdgeComponent = memo(SkillEdgeInner, (prev, next) =>
  prev.sourceX === next.sourceX &&
  prev.sourceY === next.sourceY &&
  prev.targetX === next.targetX &&
  prev.targetY === next.targetY &&
  prev.sourcePosition === next.sourcePosition &&
  prev.targetPosition === next.targetPosition &&
  prev.selected === next.selected &&
  prev.data === next.data
);

SkillEdgeComponent.displayName = 'SkillEdge';
