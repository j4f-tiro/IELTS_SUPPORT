import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import { type DeckCounts } from '../../db/srs';
import { useState } from 'react';
import DeckSettingsModal from './DeckSettings';
import Heatmap from '../../components/Heatmap';

interface DeckNode {
  name: string;
  fullName: string;
  total: number;
  counts: DeckCounts;
  newPerDay: number;
  children: Map<string, DeckNode>;
}

function emptyCounts(): DeckCounts {
  return { newCount: 0, learningCount: 0, reviewCount: 0 };
}

function addCounts(a: DeckCounts, b: DeckCounts): DeckCounts {
  return {
    newCount: a.newCount + b.newCount,
    learningCount: a.learningCount + b.learningCount,
    reviewCount: a.reviewCount + b.reviewCount,
  };
}

export default function DeckBrowser({ onStudy }: { onStudy: (deck: string) => void }) {
  const [settingsDeck, setSettingsDeck] = useState<string | null>(null);
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());

  const toggleExpand = (fullName: string) => {
    setExpandedNodes(prev => {
      const next = new Set(prev);
      if (next.has(fullName)) next.delete(fullName);
      else next.add(fullName);
      return next;
    });
  };

  const tree = useLiveQuery(async () => {
    const allVocab = await db.vocab.toArray();
    const settings = await db.deck_settings.toArray();
    const settingsMap = new Map(settings.map((s) => [s.name, s.new_cards_per_day]));

    // 1. Group items by exact deck name
    const deckMap = new Map<string, string[]>();
    for (const v of allVocab) {
      const d = v.deck || 'General';
      const arr = deckMap.get(d) || [];
      arr.push(v.id);
      deckMap.set(d, arr);
    }

    // 2. Get counts for exact decks in memory (Single DB Query)
    const exactCounts = new Map<string, { total: number; counts: DeckCounts }>();
    const allStates = await db.srs_state.where('item_type').equals('vocab').toArray();
    const stateMap = new Map(allStates.map((s) => [s.item_id, s]));
    const now = new Date();

    for (const [name, ids] of deckMap) {
      let newCount = 0;
      let learningCount = 0;
      let reviewCount = 0;

      for (const vid of ids) {
        const st = stateMap.get(vid);
        if (!st) {
          newCount++;
        } else if (st.card.state === 1 || st.card.state === 3) {
          learningCount++;
        } else if (new Date(st.card.due) <= now) {
          reviewCount++;
        }
      }
      exactCounts.set(name, { total: ids.length, counts: { newCount, learningCount, reviewCount } });
    }

    // 3. Build tree
    const rootNodes = new Map<string, DeckNode>();

    const getOrCreateNode = (fullName: string): DeckNode => {
      const parts = fullName.split('::');
      const name = parts[parts.length - 1];
      
      if (parts.length === 1) {
        if (!rootNodes.has(fullName)) {
          rootNodes.set(fullName, {
            name,
            fullName,
            total: 0,
            counts: emptyCounts(),
            newPerDay: settingsMap.get(fullName) ?? 20,
            children: new Map()
          });
        }
        return rootNodes.get(fullName)!;
      }

      const parentName = parts.slice(0, -1).join('::');
      const parentNode = getOrCreateNode(parentName);
      
      if (!parentNode.children.has(fullName)) {
        parentNode.children.set(fullName, {
          name,
          fullName,
          total: 0,
          counts: emptyCounts(),
          newPerDay: settingsMap.get(fullName) ?? parentNode.newPerDay, // inherit if not set
          children: new Map()
        });
      }
      return parentNode.children.get(fullName)!;
    };

    // First ensure all exact decks exist in tree
    for (const name of deckMap.keys()) {
      getOrCreateNode(name);
    }

    // Recursive aggregation function
    const aggregate = (node: DeckNode) => {
      // Start with exact counts for this specific node
      const exact = exactCounts.get(node.fullName) || { total: 0, counts: emptyCounts() };
      node.total = exact.total;
      node.counts = { ...exact.counts };

      // Add children's aggregated counts
      for (const child of node.children.values()) {
        aggregate(child);
        node.total += child.total;
        node.counts = addCounts(node.counts, child.counts);
      }
    };

    for (const root of rootNodes.values()) {
      aggregate(root);
    }

    // Sort root nodes by due count
    const sortedRoots = Array.from(rootNodes.values()).sort((a, b) => {
      const aDue = a.counts.learningCount + a.counts.reviewCount + a.counts.newCount;
      const bDue = b.counts.learningCount + b.counts.reviewCount + b.counts.newCount;
      return bDue - aDue;
    });

    return sortedRoots;
  }, []);

  if (!tree) return <p><span className="spinner" /> Đang tải deck…</p>;

  const totalDue = tree.reduce((s, d) => s + d.counts.learningCount + d.counts.reviewCount, 0);
  const totalNew = tree.reduce((s, d) => s + d.counts.newCount, 0);

  const renderNode = (node: DeckNode, level: number) => {
    const hasChildren = node.children.size > 0;
    const isExpanded = expandedNodes.has(node.fullName);
    const hasDue = node.counts.newCount + node.counts.learningCount + node.counts.reviewCount > 0;

    return (
      <div key={node.fullName} className="deck-node-wrapper">
        <div 
          className={`deck-card ${hasDue ? '' : 'deck-done'} ${level > 0 ? 'sub-deck' : ''}`}
          style={{ marginLeft: level * 24 }}
        >
          <div className="deck-header" style={{ cursor: hasChildren ? 'pointer' : 'default' }} onClick={() => hasChildren && toggleExpand(node.fullName)}>
            <div className="deck-icon" style={{ width: 24, textAlign: 'center' }}>
              {hasChildren ? (isExpanded ? '📂' : '📁') : '📚'}
            </div>
            <div className="deck-info">
              <div className="deck-name">{node.name}</div>
              <div className="deck-meta">{node.total} từ · {node.newPerDay} mới/ngày</div>
            </div>
            <button
              className="btn ghost sm"
              title="Cài đặt deck"
              onClick={(e) => { e.stopPropagation(); setSettingsDeck(node.fullName); }}
            >
              ⚙️
            </button>
          </div>

          <div className="deck-counts">
            <div className="deck-count new">
              <span className="deck-count-num">{node.counts.newCount}</span>
              <span className="deck-count-lbl">Mới</span>
            </div>
            <div className="deck-count learning">
              <span className="deck-count-num">{node.counts.learningCount}</span>
              <span className="deck-count-lbl">Đang học</span>
            </div>
            <div className="deck-count review">
              <span className="deck-count-num">{node.counts.reviewCount}</span>
              <span className="deck-count-lbl">Ôn lại</span>
            </div>
          </div>

          <button
            className={`btn ${hasDue ? 'primary' : ''} deck-study-btn`}
            onClick={(e) => { e.stopPropagation(); onStudy(node.fullName); }}
            disabled={!hasDue}
          >
            {hasDue ? '▶ Học' : '✓ Xong'}
          </button>
        </div>

        {hasChildren && isExpanded && (
          <div className="deck-children">
            {Array.from(node.children.values())
              .sort((a, b) => a.name.localeCompare(b.name))
              .map(child => renderNode(child, level + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <h1 className="page-title">Từ vựng 📚</h1>
      
      <div style={{ marginBottom: 24, padding: 16, background: 'var(--bg-card)', borderRadius: 12, border: '1px solid var(--border)' }}>
        <Heatmap />
      </div>

      <p className="page-sub">
        {totalNew} thẻ mới · {totalDue} thẻ tới hạn
      </p>

      {(totalNew + totalDue > 0) && (
        <button className="btn primary deck-study-all" onClick={() => onStudy('__all__')}>
          ▶ Học tổng — {totalDue + totalNew} thẻ
        </button>
      )}

      <div className="deck-list">
        {tree.map(root => renderNode(root, 0))}
      </div>

      {settingsDeck && (
        <DeckSettingsModal
          deckName={settingsDeck}
          onClose={() => setSettingsDeck(null)}
        />
      )}
    </>
  );
}
