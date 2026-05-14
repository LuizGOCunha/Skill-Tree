import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { SkillNode } from '../types';

export const TIER_SIZE: Record<string, number> = {
  root: 88,
  keystone: 64,
  notable: 46,
  small: 32,
};

function SkillNodeInner({ data, selected }: NodeProps<SkillNode>) {
  const size = TIER_SIZE[data.tier] ?? 32;

  return (
    <div
      className={`skill-node skill-node--${data.tier}${selected ? ' skill-node--selected' : ''}`}
      style={{ width: size, height: size }}
      title={data.title}
    >
      {/* Source-only handles — visible as glowing dots on hover (ConnectionMode.Loose lets them receive too) */}
      <Handle type="source" position={Position.Top}    id="t" className="skill-handle" />
      <Handle type="source" position={Position.Right}  id="r" className="skill-handle" />
      <Handle type="source" position={Position.Bottom} id="b" className="skill-handle" />
      <Handle type="source" position={Position.Left}   id="l" className="skill-handle" />

      <div className="skill-node__inner">
        {data.tier === 'root'     && <span className="skill-node__icon">✦</span>}
        {data.tier === 'keystone' && <span className="skill-node__icon">◆</span>}
      </div>

      {data.title && (
        <div className="skill-node__label">{data.title}</div>
      )}
    </div>
  );
}

export const SkillNodeComponent = memo(SkillNodeInner, (prev, next) =>
  prev.selected === next.selected && prev.data === next.data
);

SkillNodeComponent.displayName = 'SkillNode';
