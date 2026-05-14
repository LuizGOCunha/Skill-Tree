import type { ChangeEvent } from 'react';
import type { NodeTier, SkillData } from '../types';

interface NodeEditorProps {
  nodeId: string;
  data: SkillData;
  onChange: (id: string, patch: Partial<SkillData>) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

const TIERS: { value: NodeTier; label: string; description: string }[] = [
  { value: 'root', label: 'Core', description: 'Origin node — the centre of the tree' },
  { value: 'keystone', label: 'Keystone', description: 'Major decision point' },
  { value: 'notable', label: 'Notable', description: 'Significant milestone' },
  { value: 'small', label: 'Small', description: 'Minor passive node' },
];

export function NodeEditor({ nodeId, data, onChange, onDelete, onClose }: NodeEditorProps) {
  const handle = (field: keyof SkillData) =>
    (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      onChange(nodeId, { [field]: e.target.value });

  return (
    <aside className="node-editor">
      <header className="node-editor__header">
        <h2 className="node-editor__title">Edit Node</h2>
        <button className="node-editor__close" onClick={onClose} title="Close">✕</button>
      </header>

      <div className="node-editor__body">
        <label className="node-editor__label">
          Title
          <input
            className="node-editor__input"
            type="text"
            value={data.title}
            onChange={handle('title')}
            placeholder="Node title…"
            maxLength={60}
          />
        </label>

        <label className="node-editor__label">
          Description
          <textarea
            className="node-editor__textarea"
            value={data.description}
            onChange={handle('description')}
            placeholder="Describe this node…"
            rows={5}
            maxLength={400}
          />
        </label>

        <fieldset className="node-editor__fieldset">
          <legend className="node-editor__legend">Tier</legend>
          <div className="node-editor__tiers">
            {TIERS.map(t => (
              <label
                key={t.value}
                className={`tier-option tier-option--${t.value}${data.tier === t.value ? ' tier-option--active' : ''}`}
              >
                <input
                  type="radio"
                  name="tier"
                  value={t.value}
                  checked={data.tier === t.value}
                  onChange={handle('tier')}
                  className="tier-option__radio"
                />
                <span className="tier-option__dot" />
                <span className="tier-option__info">
                  <strong>{t.label}</strong>
                  <small>{t.description}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <footer className="node-editor__footer">
        <button
          className="node-editor__btn node-editor__btn--danger"
          onClick={() => onDelete(nodeId)}
        >
          Delete node
        </button>
      </footer>
    </aside>
  );
}
