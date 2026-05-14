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

// ─── Session persistence (IndexedDB) ─────────────────────────────────────────
// We store both the FileSystemFileHandle (for future saves) and the tree content
// (for startup restore). Reading from the handle requires file permission which
// may not be granted automatically on app restart, so we never rely on it for
// loading — only for writing.
const META_DB    = 'skill-tree-meta';
const META_STORE = 'session';

function openMetaDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(META_DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (db.objectStoreNames.contains('handles')) db.deleteObjectStore('handles');
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}

async function persistSession(
  handle: FileSystemFileHandle,
  nodes: SkillNode[],
  edges: SkillEdge[],
): Promise<void> {
  const db = await openMetaDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readwrite');
    const store = tx.objectStore(META_STORE);
    store.put(handle,          'handle');
    store.put({ nodes, edges }, 'content');
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error);
  });
}

async function restoreSession(): Promise<{
  handle: FileSystemFileHandle;
  nodes: SkillNode[];
  edges: SkillEdge[];
} | null> {
  const db = await openMetaDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readonly');
    const store = tx.objectStore(META_STORE);
    const hReq = store.get('handle');
    const cReq = store.get('content');
    tx.oncomplete = () => {
      const handle  = hReq.result  as FileSystemFileHandle | undefined;
      const content = cReq.result  as { nodes: SkillNode[]; edges: SkillEdge[] } | undefined;
      resolve(handle && content ? { handle, ...content } : null);
    };
    tx.onerror = () => reject(tx.error);
  });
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
  const { screenToFlowPosition, fitView, setCenter, getNode } = useReactFlow<SkillNode, SkillEdge>();

  const seed = useMemo(() => buildSeedData(), []);

  const [nodes, setNodes, onNodesChange] = useNodesState<SkillNode>(seed.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<SkillEdge>(seed.edges);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [affinityMode, setAffinityMode]     = useState(false);
  const [fileHandle, setFileHandle]         = useState<FileSystemFileHandle | null>(null);
  const [saveFlash, setSaveFlash]           = useState(false);

  // Restore last session on startup
  useEffect(() => {
    restoreSession().then(session => {
      if (!session) return;
      setFileHandle(session.handle);
      setNodes(session.nodes);
      setEdges(session.edges);
      setTimeout(() => fitView({ padding: 0.12, duration: 700 }), 30);
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedNode = useMemo(
    () => nodes.find(n => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  );

  // ── Center on selection ───────────────────────────────────────────────────
  const centerDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewportZoomRef = useRef(1);

  useEffect(() => {
    if (centerDebounceRef.current !== null) { clearTimeout(centerDebounceRef.current); centerDebounceRef.current = null; }
    if (!selectedNodeId) return;

    centerDebounceRef.current = setTimeout(() => {
      centerDebounceRef.current = null;
      const node = getNode(selectedNodeId);
      if (!node) return;
      const size = TIER_SIZE[node.data.tier] ?? 32;
      setCenter(node.position.x + size / 2, node.position.y + size / 2, { zoom: viewportZoomRef.current, duration: 350 });
    }, 80);

    return () => {
      if (centerDebounceRef.current !== null) { clearTimeout(centerDebounceRef.current); centerDebounceRef.current = null; }
    };
  }, [selectedNodeId, getNode, setCenter]);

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

  // Keyboard handler — Delete/Backspace, Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault(); onSaveRef.current(); return;
      }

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
    if (!confirm('Reset to a blank tree? Unsaved changes will be lost.')) return;
    const { nodes: sn, edges: se } = buildSeedData();
    setNodes(sn); setEdges(se); setSelectedNodeId(null); setFileHandle(null);
    setTimeout(() => fitView({ padding: 0.12, duration: 700 }), 30);
  }, [setNodes, setEdges, fitView]);

  const flash = useCallback(() => {
    setSaveFlash(true);
    setTimeout(() => setSaveFlash(false), 1200);
  }, []);

  const onSaveAs = useCallback(async () => {
    const content = JSON.stringify({ nodes, edges }, null, 2);
    const ts = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
    const defaultName = `my-skilltree_${ts}.json`;
    if ('showSaveFilePicker' in window) {
      try {
        const handle = await (window as any).showSaveFilePicker({
          suggestedName: defaultName,
          types: [{ description: 'Skill Tree JSON', accept: { 'application/json': ['.json'] } }],
        });
        setFileHandle(handle);
        const writable = await handle.createWritable();
        await writable.write(content);
        await writable.close();
        persistSession(handle, nodes, edges).catch(() => {});
        flash();
      } catch (err) {
        if ((err as any).name !== 'AbortError') console.error(err);
      }
    } else {
      const blob = new Blob([content], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement('a'), { href: url, download: defaultName }).click();
      URL.revokeObjectURL(url);
      flash();
    }
  }, [nodes, edges, flash]);

  const onSave = useCallback(async () => {
    if (!fileHandle) { onSaveAs(); return; }
    const content = JSON.stringify({ nodes, edges }, null, 2);
    try {
      const writable = await fileHandle.createWritable();
      await writable.write(content);
      await writable.close();
      persistSession(fileHandle, nodes, edges).catch(() => {});
      flash();
    } catch {
      onSaveAs();
    }
  }, [fileHandle, nodes, edges, onSaveAs, flash]);

  // Stable ref so the keyboard handler doesn't re-register on every node change
  const onSaveRef = useRef(onSave);
  useEffect(() => { onSaveRef.current = onSave; }, [onSave]);

  const onLoadFromFile = useCallback(async () => {
    if ('showOpenFilePicker' in window) {
      try {
        const [handle] = await (window as any).showOpenFilePicker({
          types: [{ description: 'Skill Tree JSON', accept: { 'application/json': ['.json'] } }],
        });
        setFileHandle(handle);
        const file = await handle.getFile();
        const { nodes: ns, edges: es } = JSON.parse(await file.text());
        setNodes(ns); setEdges(es); setSelectedNodeId(null);
        persistSession(handle, ns, es).catch(() => {});
        setTimeout(() => fitView({ padding: 0.12, duration: 700 }), 30);
      } catch (err) {
        if ((err as any).name !== 'AbortError') alert('Could not parse skill tree file.');
      }
    } else {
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
    }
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
          <span
            className={`toolbar__file-badge${fileHandle ? '' : ' toolbar__file-badge--unsaved'}`}
            title={fileHandle ? `Ctrl+S saves to: ${fileHandle.name}` : 'Not saved to a file yet — click Save to choose a location'}
          >
            {fileHandle ? fileHandle.name : 'Unsaved'}
          </span>
          <button
            className={`btn btn--file${saveFlash ? ' btn--saved' : ''}`}
            onClick={onSave}
            title={fileHandle ? `Save to ${fileHandle.name} (Ctrl+S)` : 'Choose where to save (Ctrl+S)'}
          >
            💾 {saveFlash ? 'Saved!' : 'Save'}
          </button>
          <button className="btn btn--file" onClick={onSaveAs} title="Save to a new file">
            Save As
          </button>
          <button className="btn btn--file" onClick={onLoadFromFile} title="Load a .json skill tree file">📂 Load</button>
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
          onMove={(_, vp) => { viewportZoomRef.current = vp.zoom; }}
          connectionMode={ConnectionMode.Loose}
          deleteKeyCode={null}
          zoomOnDoubleClick={false}
          minZoom={0.08}
          maxZoom={3}
          onlyRenderVisibleElements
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
