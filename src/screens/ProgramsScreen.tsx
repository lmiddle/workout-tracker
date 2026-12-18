import { useCallback, useEffect, useState } from 'react';
import Header from '../components/Header';
import type { Program } from '../db/types';
import { createProgram, deleteProgram, listPrograms, reorderPrograms, setProgramArchived } from '../db/db';
import { moveItem } from '../db/model';
import { navigate } from '../router';

export default function ProgramsScreen() {
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const reload = useCallback(async () => setPrograms(await listPrograms()), []);
  useEffect(() => {
    void reload();
  }, [reload]);

  if (!programs) return <Header title="Programs" />;

  const active = programs.filter((p) => !p.archived);
  const archived = programs.filter((p) => p.archived);

  async function handleCreate() {
    const name = window.prompt('Program name', '');
    if (name === null) return;
    const program = await createProgram(name);
    navigate(`/program/${program.id}`);
  }

  async function handleMove(index: number, delta: number) {
    const reordered = moveItem(active, index, index + delta);
    // Archived programs keep their place after the active ones.
    await reorderPrograms([...reordered, ...archived].map((p) => p.id));
    await reload();
  }

  async function handleRestore(id: string) {
    await setProgramArchived(id, false);
    await reload();
  }

  async function handleDelete(p: Program) {
    if (!window.confirm(`Delete "${p.name}" permanently? Past workout history is kept.`)) return;
    await deleteProgram(p.id);
    await reload();
  }

  return (
    <>
      <Header
        title="Programs"
        actions={
          <a className="icon-btn" href="#/settings" aria-label="Settings">
            ⚙
          </a>
        }
      />
      <main className="screen">
        {active.length === 0 && (
          <div className="empty">
            <p>No programs yet.</p>
            <p className="muted">Create one, e.g. "Lower Body Day".</p>
          </div>
        )}

        <ul className="list">
          {active.map((p, i) => (
            <li key={p.id} className="card card-row">
              <a className="card-main" href={`#/program/${p.id}`}>
                <span className="card-title">{p.name}</span>
                <span className="card-sub">
                  Mobility {p.sections.mobility.length} · Workout {p.sections.workout.length}
                </span>
              </a>
              <div className="reorder">
                <button
                  className="icon-btn"
                  aria-label={`Move ${p.name} up`}
                  disabled={i === 0}
                  onClick={() => handleMove(i, -1)}
                >
                  ▲
                </button>
                <button
                  className="icon-btn"
                  aria-label={`Move ${p.name} down`}
                  disabled={i === active.length - 1}
                  onClick={() => handleMove(i, 1)}
                >
                  ▼
                </button>
              </div>
            </li>
          ))}
        </ul>

        <button className="btn btn-primary btn-block" onClick={handleCreate}>
          + New program
        </button>

        {archived.length > 0 && (
          <section className="archived">
            <button className="btn btn-ghost btn-block" onClick={() => setShowArchived((s) => !s)}>
              {showArchived ? 'Hide' : 'Show'} archived ({archived.length})
            </button>
            {showArchived && (
              <ul className="list">
                {archived.map((p) => (
                  <li key={p.id} className="card card-row card-archived">
                    <a className="card-main" href={`#/program/${p.id}`}>
                      <span className="card-title">{p.name}</span>
                      <span className="card-sub">Archived</span>
                    </a>
                    <div className="row-actions">
                      <button className="btn btn-small" onClick={() => handleRestore(p.id)}>
                        Restore
                      </button>
                      <button className="btn btn-small btn-danger" onClick={() => handleDelete(p)}>
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>
    </>
  );
}
