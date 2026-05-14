import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  addEdge,
  useNodesState,
  useEdgesState,
  useReactFlow,
  type Connection,
  type FinalConnectionState,
  type NodeMouseHandler,
  ConnectionMode,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { SkillNodeComponent, TIER_SIZE } from './components/SkillNode';
import { SkillEdgeComponent } from './components/SkillEdge';
import { NodeEditor } from './components/NodeEditor';
import type { SkillNode, SkillEdge, SkillData } from './types';

// ─── Type maps (outside component to avoid remount) ───────────────────────────
const nodeTypes = { skill: SkillNodeComponent };
const edgeTypes = { skill: SkillEdgeComponent };

// ─── Persistence ─────────────────────────────────────────────────────────────
const STORAGE_KEY = 'skill-tree-v2';

function saveToStorage(nodes: SkillNode[], edges: SkillEdge[]) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ nodes, edges })); } catch { /* noop */ }
}

function loadFromStorage(): { nodes: SkillNode[]; edges: SkillEdge[] } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

// ─── Radial auto-layout ───────────────────────────────────────────────────────
function computeRadialLayout(nodes: SkillNode[], edges: SkillEdge[]): SkillNode[] {
  if (nodes.length === 0) return nodes;

  const adj = new Map<string, string[]>();
  nodes.forEach(n => adj.set(n.id, []));
  edges.forEach(e => {
    if (e.data?.kind !== 'affinity') {
      adj.get(e.source)?.push(e.target);
      adj.get(e.target)?.push(e.source);
    }
  });

  const root = nodes.find(n => n.data.tier === 'root') ?? nodes[0];
  const levelMap = new Map<string, number>();
  const parentMap = new Map<string, string>();
  const queue = [root.id];
  levelMap.set(root.id, 0);

  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const nb of adj.get(id) ?? []) {
      if (!levelMap.has(nb)) {
        levelMap.set(nb, (levelMap.get(id) ?? 0) + 1);
        parentMap.set(nb, id);
        queue.push(nb);
      }
    }
  }

  nodes.forEach(n => {
    if (!levelMap.has(n.id)) {
      const maxLvl = Math.max(...Array.from(levelMap.values()), 0);
      levelMap.set(n.id, maxLvl + 1);
    }
  });

  const byLevel = new Map<number, string[]>();
  levelMap.forEach((lvl, id) => {
    if (!byLevel.has(lvl)) byLevel.set(lvl, []);
    byLevel.get(lvl)!.push(id);
  });

  const RADIUS_STEP = 240;
  const posMap = new Map<string, { x: number; y: number }>();
  posMap.set(root.id, { x: 0, y: 0 });

  const maxLevel = Math.max(...Array.from(levelMap.values()));
  for (let lvl = 1; lvl <= maxLevel; lvl++) {
    const atLevel = byLevel.get(lvl) ?? [];
    atLevel.sort((a, b) => (parentMap.get(a) ?? '').localeCompare(parentMap.get(b) ?? ''));
    atLevel.forEach((id, i) => {
      const angle = (i / atLevel.length) * 2 * Math.PI - Math.PI / 2;
      const r = lvl * RADIUS_STEP;
      posMap.set(id, { x: Math.cos(angle) * r, y: Math.sin(angle) * r });
    });
  }

  return nodes.map(n => ({ ...n, position: posMap.get(n.id) ?? n.position }));
}

// ─── Seed data ────────────────────────────────────────────────────────────────
function buildSeedData(): { nodes: SkillNode[]; edges: SkillEdge[] } {
  return {
    nodes: [{
      id: 'root',
      type: 'skill',
      position: { x: 0, y: 0 },
      data: { title: 'Core', description: '', tier: 'root' },
    }],
    edges: [],
  };
}

// ─── Inner component ──────────────────────────────────────────────────────────
function SkillTreeInner() {
  const { screenToFlowPosition, fitView, setCenter, setViewport, getViewport, getNode } = useReactFlow<SkillNode, SkillEdge>();

  const saved = useMemo(() => loadFromStorage(), []);
  const seed  = useMemo(() => buildSeedData(), []);

  const [nodes, setNodes, onNodesChange] = useNodesState<SkillNode>(saved?.nodes ?? seed.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<SkillEdge>(saved?.edges ?? seed.edges);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [affinityMode, setAffinityMode]     = useState(false);

  const selectedNode = useMemo(
    () => nodes.find(n => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  );

  // ── Selection zoom ─────────────────────────────────────────────────────────
  const savedViewportRef        = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const prevSelectedIdRef       = useRef<string | null>(null);
  const switchTimerRef          = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewportClearTimerRef   = useRef<ReturnType<typeof setTimeout> | null>(null);

  const ZOOM_IN       = 1.4;
  const ZOOM_DURATION = 350;

  useEffect(() => {
    // Cancel any pending timers from the previous selection state
    if (switchTimerRef.current !== null) {
      clearTimeout(switchTimerRef.current);
      switchTimerRef.current = null;
    }
    if (viewportClearTimerRef.current !== null) {
      clearTimeout(viewportClearTimerRef.current);
      viewportClearTimerRef.current = null;
    }

    if (selectedNodeId) {
      const node = getNode(selectedNodeId);
      if (!node) return;
      const size = TIER_SIZE[node.data.tier] ?? 32;
      const cx = node.position.x + size / 2;
      const cy = node.position.y + size / 2;

      if (prevSelectedIdRef.current !== null && prevSelectedIdRef.current !== selectedNodeId) {
        // Switching nodes: zoom out to saved viewport, then zoom in on new node
        if (savedViewportRef.current) setViewport(savedViewportRef.current, { duration: ZOOM_DURATION });
        switchTimerRef.current = setTimeout(() => {
          switchTimerRef.current = null;
          setCenter(cx, cy, { zoom: ZOOM_IN, duration: ZOOM_DURATION });
        }, ZOOM_DURATION + 50);
      } else {
        // First selection (or rapid re-selection after deselect): capture viewport only if
        // no valid base is already saved — preserves the real base across rapid deselect→select
        if (!savedViewportRef.current) savedViewportRef.current = getViewport();
        setCenter(cx, cy, { zoom: ZOOM_IN, duration: ZOOM_DURATION });
      }
      prevSelectedIdRef.current = selectedNodeId;
    } else {
      // Deselection: start zoom-out but delay clearing the saved viewport so a rapid
      // re-selection (e.g. double-click creating a node) still has the correct base
      if (savedViewportRef.current) setViewport(savedViewportRef.current, { duration: ZOOM_DURATION });
      prevSelectedIdRef.current = null;
      viewportClearTimerRef.current = setTimeout(() => {
        savedViewportRef.current = null;
        viewportClearTimerRef.current = null;
      }, ZOOM_DURATION + 100);
    }
  }, [selectedNodeId, getNode, setCenter, setViewport, getViewport]);

  // ── Undo / Redo ────────────────────────────────────────────────────────────
  const historyRef  = useRef<{ nodes: SkillNode[]; edges: SkillEdge[] }[]>([]);
  const historyIdx  = useRef(-1);
  const skipRecord  = useRef(false);

  // Snapshot state after every settled change (debounced so dragging doesn't flood)
  useEffect(() => {
    if (skipRecord.current) { skipRecord.current = false; return; }
    const id = setTimeout(() => {
      const h = historyRef.current;
      h.splice(historyIdx.current + 1);          // discard any forward (redo) history
      h.push({ nodes, edges });
      if (h.length > 100) h.splice(0, h.length - 100);
      historyIdx.current = h.length - 1;
    }, 300);
    return () => clearTimeout(id);
  }, [nodes, edges]);

  const undo = useCallback(() => {
    if (historyIdx.current <= 0) return;
    historyIdx.current--;
    const snap = historyRef.current[historyIdx.current];
    skipRecord.current = true;
    setNodes(snap.nodes);
    setEdges(snap.edges);
    setSelectedNodeId(null);
  }, [setNodes, setEdges]);

  const redo = useCallback(() => {
    if (historyIdx.current >= historyRef.current.length - 1) return;
    historyIdx.current++;
    const snap = historyRef.current[historyIdx.current];
    skipRecord.current = true;
    setNodes(snap.nodes);
    setEdges(snap.edges);
    setSelectedNodeId(null);
  }, [setNodes, setEdges]);

  // Auto-save
  useEffect(() => {
    const id = setTimeout(() => saveToStorage(nodes, edges), 500);
    return () => clearTimeout(id);
  }, [nodes, edges]);

  // Keyboard handler — Delete/Backspace, Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.ctrlKey && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault(); undo(); return;
      }
      if (e.ctrlKey && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault(); redo(); return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeId) {
          setNodes(nds => nds.filter(n => n.id !== selectedNodeId));
          setEdges(eds => eds.filter(ex => ex.source !== selectedNodeId && ex.target !== selectedNodeId));
          setSelectedNodeId(null);
        } else {
          const selectedEdge = edges.find(ex => ex.selected);
          if (selectedEdge) setEdges(eds => eds.filter(ex => ex.id !== selectedEdge.id));
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedNodeId, edges, setNodes, setEdges, undo, redo]);

  const onConnect = useCallback((params: Connection) => {
    setEdges(eds => addEdge({
      ...params,
      id: `edge-${Date.now()}`,
      type: 'skill',
      data: { kind: affinityMode ? 'affinity' : 'connection' },
    }, eds));
  }, [affinityMode, setEdges]);

  const onConnectEnd = useCallback((event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
    if (state.isValid) return;
    const { clientX, clientY } = 'changedTouches' in event
      ? event.changedTouches[0]
      : (event as MouseEvent);
    const position = screenToFlowPosition({ x: clientX, y: clientY });
    const newId = `skill-${Date.now()}`;

    setNodes(nds => [...nds, {
      id: newId, type: 'skill', position,
      data: { title: 'New Node', description: '', tier: 'small' },
    }]);
    if (state.fromNode) {
      setEdges(eds => [...eds, {
        id: `edge-${Date.now()}`,
        source: state.fromNode!.id,
        target: newId,
        type: 'skill',
        data: { kind: affinityMode ? 'affinity' : 'connection' },
      }]);
    }
    setSelectedNodeId(newId);
  }, [screenToFlowPosition, setNodes, setEdges, affinityMode]);

  const onNodeClick: NodeMouseHandler<SkillNode> = useCallback((_, node) => {
    setSelectedNodeId(node.id);
  }, []);

  const onPaneClick = useCallback((e: React.MouseEvent) => {
    if (e.detail === 2) {
      // double-click → add new node
      const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const newId = `skill-${Date.now()}`;
      setNodes(nds => [...nds, { id: newId, type: 'skill', position, data: { title: 'New Node', description: '', tier: 'small' } }]);
      setSelectedNodeId(newId);
    } else {
      setSelectedNodeId(null);
    }
  }, [screenToFlowPosition, setNodes]);

  const onUpdateNode = useCallback((id: string, patch: Partial<SkillData>) => {
    setNodes(nds => nds.map(n => n.id === id ? { ...n, data: { ...n.data, ...patch } } : n));
  }, [setNodes]);

  const onDeleteNode = useCallback((id: string) => {
    setNodes(nds => nds.filter(n => n.id !== id));
    setEdges(eds => eds.filter(e => e.source !== id && e.target !== id));
    setSelectedNodeId(null);
  }, [setNodes, setEdges]);

  const onAddNode = useCallback(() => {
    const angle = Math.random() * 2 * Math.PI;
    const r = 240 + Math.random() * 80;
    const base = selectedNode?.position ?? { x: 0, y: 0 };
    const newId = `skill-${Date.now()}`;
    setNodes(nds => [...nds, {
      id: newId, type: 'skill',
      position: { x: base.x + Math.cos(angle) * r, y: base.y + Math.sin(angle) * r },
      data: { title: 'New Node', description: '', tier: 'small' },
    }]);
    setSelectedNodeId(newId);
  }, [selectedNode, setNodes]);

  const onAutoLayout = useCallback(() => {
    setNodes(nds => computeRadialLayout(nds, edges));
    setTimeout(() => fitView({ padding: 0.12, duration: 700 }), 30);
  }, [setNodes, edges, fitView]);

  const onReset = useCallback(() => {
    if (!confirm('Reset to the example tree? Unsaved changes will be lost.')) return;
    const { nodes: sn, edges: se } = buildSeedData();
    setNodes(sn); setEdges(se); setSelectedNodeId(null);
    setTimeout(() => fitView({ padding: 0.12, duration: 700 }), 30);
  }, [setNodes, setEdges, fitView]);

  const onExport = useCallback(() => {
    const blob = new Blob([JSON.stringify({ nodes, edges }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement('a'), { href: url, download: 'skill-tree.json' }).click();
    URL.revokeObjectURL(url);
  }, [nodes, edges]);

  const onLoadFromFile = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = ev => {
        try {
          const { nodes: ns, edges: es } = JSON.parse(ev.target!.result as string);
          setNodes(ns); setEdges(es); setSelectedNodeId(null);
          setTimeout(() => fitView({ padding: 0.12, duration: 700 }), 30);
        } catch { alert('Could not parse skill tree file.'); }
      };
      reader.readAsText(file);
    });
    input.click();
  }, [setNodes, setEdges, fitView]);

  return (
    <div className="app">
      <header className="toolbar">
        <div className="toolbar__brand">
          <span className="toolbar__logo">✦</span>
          <span className="toolbar__title">Skill Tree</span>
        </div>
        <div className="toolbar__actions">
          <button className="btn" onClick={onAddNode}>+ Add Node</button>
          <button className="btn" onClick={onAutoLayout}>⟳ Auto Layout</button>
          <button
            className={`btn btn--toggle${affinityMode ? ' btn--active' : ''}`}
            onClick={() => setAffinityMode(v => !v)}
            title="Toggle edge type for new connections"
          >
            {affinityMode ? '⋯ Affinity' : '— Connection'}
          </button>
        </div>
        <div className="toolbar__secondary">
          <button className="btn btn--ghost" onClick={onReset}>Reset</button>
          <button className="btn btn--file" onClick={onExport} title="Save skill tree as a .json file on your computer">💾 Save to file</button>
          <button className="btn btn--file" onClick={onLoadFromFile} title="Load a previously saved .json file">📂 Load from file</button>
        </div>
      </header>

      <div className="canvas-wrap">
        <ReactFlow<SkillNode, SkillEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onConnectEnd={onConnectEnd}
          onNodeClick={onNodeClick}
          onPaneClick={onPaneClick}
          connectionMode={ConnectionMode.Loose}
          deleteKeyCode={null}
          fitView
          fitViewOptions={{ padding: 0.12, maxZoom: 0.8 }}
          minZoom={0.08}
          maxZoom={3}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={28} size={1.2} color="rgba(180,130,60,0.15)" />
          <Controls showInteractive={false} />
        </ReactFlow>

        <div className="legend">
          <span className="legend__dot legend__dot--root" />Core
          <span className="legend__dot legend__dot--keystone" />Keystone
          <span className="legend__dot legend__dot--notable" />Notable
          <span className="legend__dot legend__dot--small" />Small
          <span className="legend__sep" />
          <span className="legend__line legend__line--conn" />Connection
          <span className="legend__line legend__line--aff" />Affinity
        </div>

        <div className="hint">Double-click canvas to add node · hover node then drag a dot to connect · click node to edit</div>
      </div>

      {selectedNode && (
        <NodeEditor
          key={selectedNode.id}
          nodeId={selectedNode.id}
          data={selectedNode.data}
          onChange={onUpdateNode}
          onDelete={onDeleteNode}
          onClose={() => setSelectedNodeId(null)}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ReactFlowProvider>
      <SkillTreeInner />
    </ReactFlowProvider>
  );
}
