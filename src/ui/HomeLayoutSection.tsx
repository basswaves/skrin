/**
 * Settings → Home: the order of Home's rows and which show (owner's F5,
 * round 14, D3 option A). Each row is a line with Move up, Move down and
 * Shown, the same by mouse, keyboard and remote; "Put back as it was" when
 * anything differs. Home follows at once (homeLayout.ts).
 *
 * A button keeps its focus key when its row moves, so the ring goes with the
 * row: Move up pressed five times walks the row up five places.
 */
import FocusButton from './FocusButton';
import FocusGroup from './FocusGroup';
import {
  HOME_ROW_NAMES,
  DEFAULT_HOME_ROWS,
  isDefaultLayout,
  moveRow,
  setHomeLayout,
  showRow,
  useHomeLayout,
} from './homeLayout';

export default function HomeLayoutSection() {
  const rows = useHomeLayout();
  return (
    <section className="settings-section">
      <h2>Home</h2>
      <p className="settings-intro">
        The rows on Home, top to bottom. Move a row up or down, or hide it. A row with nothing in it
        stays out of sight anyway.
      </p>
      <div className="home-layout">
        {rows.map((row, i) => (
          <FocusGroup kind="row" key={row.kind} className={`home-layout-row ${row.hidden ? 'is-hidden' : ''}`}>
            <span className="home-layout-name">{HOME_ROW_NAMES[row.kind]}</span>
            <FocusButton
              focusKey={`home-row:${row.kind}:up`}
              className={`choice ${i === 0 ? 'at-end' : ''}`}
              onSelect={() => void setHomeLayout(moveRow(rows, row.kind, -1))}
            >
              ↑ Move up
            </FocusButton>
            <FocusButton
              focusKey={`home-row:${row.kind}:down`}
              className={`choice ${i === rows.length - 1 ? 'at-end' : ''}`}
              onSelect={() => void setHomeLayout(moveRow(rows, row.kind, 1))}
            >
              ↓ Move down
            </FocusButton>
            <FocusButton
              focusKey={`home-row:${row.kind}:shown`}
              className={`choice ${row.hidden ? '' : 'chosen'}`}
              onSelect={() => void setHomeLayout(showRow(rows, row.kind, row.hidden))}
            >
              {row.hidden ? 'Hidden' : '✓ Shown'}
            </FocusButton>
          </FocusGroup>
        ))}
      </div>
      {!isDefaultLayout(rows) && (
        <FocusButton
          focusKey="home-layout-reset"
          className="btn-secondary"
          onSelect={() => void setHomeLayout(DEFAULT_HOME_ROWS.map((kind) => ({ kind, hidden: false })))}
        >
          Put back as it was
        </FocusButton>
      )}
    </section>
  );
}
