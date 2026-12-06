/**
 * Settings → Profiles (PROFILES.md §3): add a profile (name, colour; Skrin's
 * own coloured letter tile), rename, colour, delete. Adding the second one
 * also asks the profile in use for a name. Delete says what goes with it;
 * the last profile cannot be deleted. A child's profile is chosen when it is
 * made, and the first one makes the household PIN (PinPad.tsx). A child's
 * rules (round 17 B2, child.ts): the highest age rating in the system
 * country's own steps, the library folders it may see, minutes a day.
 *
 * Everything on the focus engine, the same by mouse, keyboard, remote and
 * controller.
 */
import { useEffect, useState } from 'react';
import ChoiceRow from './ChoiceRow';
import ConfirmButton from './ConfirmButton';
import FocusButton from './FocusButton';
import FocusGroup from './FocusGroup';
import FocusInput from './FocusInput';
import PinPad from './PinPad';
import { navFocus, useClaim } from './focusStore';
import { ProfileLetter } from './ProfilePicker';
import { userError } from './errors';
import { useSystemCountry } from './ageRating';
import { stepsFor } from '../profiles/child';
import { listLibraryRoots, type LibraryRoot } from '../library/api';
import { lastPart } from '../library/videos';
import {
  COLOURS,
  addProfile,
  deleteProfile,
  loadProfiles,
  nameOf,
  pinStatus,
  profileRoots,
  renameProfile,
  setChildRules,
  setProfileRoots,
  updateProfile,
  useProfiles,
  type Profile,
} from '../profiles/profiles';

const ADD_KEY = 'profiles-add';
const colourChoices = COLOURS.map((c, i) => ({ value: String(i), label: c.name }));

type What = 'rename' | 'colour' | 'rules';
type Editing = { id: number; what: What } | null;

const MINUTES = [
  { value: '', label: 'No limit' },
  { value: '30', label: '30 min' },
  { value: '60', label: '1 hour' },
  { value: '90', label: '1½ hours' },
  { value: '120', label: '2 hours' },
  { value: '180', label: '3 hours' },
];

export default function ProfilesSection() {
  const { list } = useProfiles();
  const [editing, setEditing] = useState<Editing>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Where the ring goes once a form closes. */
  const [backTo, setBackTo] = useState<string | null>(null);

  useEffect(() => {
    void loadProfiles();
  }, []);
  useEffect(() => {
    if (!backTo) return;
    navFocus(backTo);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBackTo(null);
  }, [backTo]);

  const close = (key: string) => {
    setEditing(null);
    setAdding(false);
    setBackTo(key);
  };
  const fail = (e: unknown) => setError(userError(e));

  return (
    <section className="settings-section profiles-section">
      <h2>Profiles</h2>
      <p className="settings-intro">
        One library, and each person&apos;s own watched marks, resume points, My list, playlists and
        settings. With more than one profile Skrin asks &ldquo;Who&apos;s watching?&rdquo; at
        start, and Home has a tile to switch.
      </p>
      <div className="profiles-list">
        {list.map((p) => (
          <ProfileRow
            key={p.id}
            profile={p}
            last={list.length <= 1}
            editing={editing?.id === p.id ? editing.what : null}
            onEdit={(what) => {
              setError(null);
              setAdding(false);
              setEditing({ id: p.id, what });
            }}
            onClose={close}
            onError={fail}
          />
        ))}
      </div>
      {error && <p className="settings-error">{error}</p>}
      {adding ? (
        <AddProfile
          list={list}
          onDone={() => close(ADD_KEY)}
          onError={fail}
        />
      ) : (
        <FocusButton
          focusKey={ADD_KEY}
          className="btn-secondary"
          onSelect={() => {
            setError(null);
            setEditing(null);
            setAdding(true);
          }}
        >
          + Add a profile
        </FocusButton>
      )}
    </section>
  );
}

function ProfileRow({
  profile: p,
  last,
  editing,
  onEdit,
  onClose,
  onError,
}: {
  profile: Profile;
  last: boolean;
  editing: What | null;
  onEdit: (what: What) => void;
  onClose: (key: string) => void;
  onError: (e: unknown) => void;
}) {
  const [name, setName] = useState(p.name);
  const renameKey = `profile:${p.id}:rename`;
  const colourKey = `profile:${p.id}:colour`;
  const rulesKey = `profile:${p.id}:rules`;
  // Opened, the ring goes into the name box (Rename itself stays: no claim would take it).
  useEffect(() => {
    if (editing === 'rename') navFocus(`${renameKey}-field`);
  }, [editing, renameKey]);
  const save = () => {
    if (!name.trim()) {
      onError('Type a name first.');
      return;
    }
    renameProfile(p.id, name)
      .then(() => loadProfiles())
      .then(() => onClose(renameKey))
      .catch(onError);
  };
  return (
    <div className="profile-row">
      <FocusGroup kind="row" className="profile-row-line">
        <ProfileLetter profile={p} small />
        <span className="profile-row-name">
          {nameOf(p)}
          {p.is_child && <span className="muted"> · child</span>}
        </span>
        <FocusButton focusKey={renameKey} className="choice" onSelect={() => onEdit('rename')}>
          Rename
        </FocusButton>
        <FocusButton focusKey={colourKey} className="choice" onSelect={() => onEdit('colour')}>
          Colour
        </FocusButton>
        {p.is_child && (
          <FocusButton focusKey={rulesKey} className="choice" onSelect={() => onEdit('rules')}>
            What they see
          </FocusButton>
        )}
        {!last && (
          <ConfirmButton
            focusKey={`profile:${p.id}:delete`}
            className="choice"
            confirmLabel={`Delete ${nameOf(p)}: their watched marks, resume points, My list, playlists and settings go`}
            onConfirm={() =>
              void deleteProfile(p.id)
                .then(() => loadProfiles())
                .then(() => onClose(ADD_KEY))
                .catch(onError)
            }
          >
            Delete
          </ConfirmButton>
        )}
      </FocusGroup>
      {last && <p className="choice-hint">The last profile cannot be deleted.</p>}
      {editing === 'rename' && (
        <FocusGroup kind="row" className="profile-rename" current={`${renameKey}-field`}>
          <FocusInput
            focusKey={`${renameKey}-field`}
            value={name}
            onChange={setName}
            placeholder="Name"
            onEnter={save}
          />
          <FocusButton className="btn-primary" onSelect={save}>
            Save
          </FocusButton>
          <FocusButton className="btn-secondary" onSelect={() => onClose(renameKey)}>
            Cancel
          </FocusButton>
        </FocusGroup>
      )}
      {editing === 'rules' && (
        <ChildRulesForm profile={p} onClose={() => onClose(rulesKey)} onError={onError} />
      )}
      {editing === 'colour' && (
        <ChoiceRow
          label={`${nameOf(p)}'s colour`}
          choices={colourChoices}
          value={String(p.colour ?? (p.id - 1) % COLOURS.length)}
          onChange={(v) =>
            void updateProfile(p.id, { colour: Number(v) })
              .then(() => loadProfiles())
              .catch(onError)
          }
        >
          <FocusButton className="btn-secondary" onSelect={() => onClose(colourKey)}>
            Done
          </FocusButton>
        </ChoiceRow>
      )}
    </div>
  );
}

function AddProfile({
  list,
  onDone,
  onError,
}: {
  list: Profile[];
  onDone: () => void;
  onError: (e: unknown) => void;
}) {
  // The profile in use, unnamed, gets a name as the second one is made.
  const unnamed = list.length === 1 && list[0].name === '' ? list[0] : null;
  const [mine, setMine] = useState('');
  const [name, setName] = useState('');
  const [colour, setColour] = useState(String(list.length % COLOURS.length));
  const [kind, setKind] = useState<'grown' | 'child'>('grown');
  const [makingPin, setMakingPin] = useState(false);
  // The form replaced the button that opened it: the ring goes to its first field.
  useClaim(unnamed ? 'profile-add-mine' : 'profile-add-name', true);

  const make = () => {
    const add = async () => {
      if (unnamed) await renameProfile(unnamed.id, mine);
      await addProfile(name, Number(colour), kind === 'child');
      await loadProfiles();
    };
    add().then(onDone).catch(onError);
  };
  const press = () => {
    // The button stays enabled: a remote cannot reach a disabled one. It says what is missing.
    if (unnamed && !mine.trim()) return onError('Type a name for the profile in use now first.');
    if (!name.trim()) return onError('Type a name for the new profile first.');
    if (kind !== 'child') return make();
    // The first child's profile makes the household PIN.
    void pinStatus()
      .then((s) => (s.set ? make() : setMakingPin(true)))
      .catch(onError);
  };

  return (
    <div className="profile-add">
      <h3>Add a profile</h3>
      {unnamed && (
        <label className="profile-field">
          <span>Your name, for the profile in use now</span>
          <FocusInput focusKey="profile-add-mine" value={mine} onChange={setMine} placeholder="Name" />
        </label>
      )}
      <label className="profile-field">
        <span>The new profile&apos;s name</span>
        <FocusInput focusKey="profile-add-name" value={name} onChange={setName} placeholder="Name" onEnter={press} />
      </label>
      <ChoiceRow label="Colour" choices={colourChoices} value={colour} onChange={setColour} />
      <ChoiceRow
        label="Whose profile"
        choices={[
          { value: 'grown', label: 'A grown-up' },
          { value: 'child', label: 'A child' },
        ]}
        value={kind}
        onChange={setKind}
        note="A child's profile puts Settings behind a four-digit household PIN, made with the first child's profile. Grown-ups' profiles stay open."
      />
      <FocusGroup kind="row" className="profile-add-buttons">
        <FocusButton focusKey="profile-add-make" className="btn-primary" onSelect={press}>
          Add
        </FocusButton>
        <FocusButton className="btn-secondary" onSelect={onDone}>
          Cancel
        </FocusButton>
      </FocusGroup>
      {makingPin && (
        <PinPad
          mode="make"
          title="The household PIN"
          onDone={() => {
            setMakingPin(false);
            make();
          }}
          onCancel={() => setMakingPin(false)}
        />
      )}
    </div>
  );
}

/**
 * A child's rules: the highest age rating (the system country's own steps;
 * a title with none known here shows only from an allowed folder), the
 * library folders it may see (Videos folders off at first: home videos have
 * no rating), and minutes a day.
 */
function ChildRulesForm({
  profile: p,
  onClose,
  onError,
}: {
  profile: Profile;
  onClose: () => void;
  onError: (e: unknown) => void;
}) {
  const country = useSystemCountry();
  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  const [allowed, setAllowed] = useState<number[] | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([listLibraryRoots(), profileRoots(p.id)])
      .then(([all, mine]) => {
        if (!live) return;
        setRoots(all);
        setAllowed(mine);
      })
      .catch(onError);
    return () => {
      live = false;
    };
  }, [p.id, onError]);

  const steps = stepsFor(country).steps;
  const ratings = [{ value: '', label: 'No limit' }, ...steps.map((s) => ({ value: s, label: s }))];
  const saveRules = (ceiling: string | null, minutes: number | null) =>
    void setChildRules(p.id, ceiling, minutes)
      .then(() => loadProfiles())
      .catch(onError);
  const toggle = (root: number, on: boolean) => {
    const next = on ? [...(allowed ?? []), root] : (allowed ?? []).filter((r) => r !== root);
    setAllowed(next);
    void setProfileRoots(p.id, next)
      .then(() => loadProfiles())
      .catch(onError);
  };
  if (allowed === null) return null;
  return (
    <div className="profile-rules">
      <ChoiceRow
        label={`Highest age rating${country ? ` (${country})` : ''}`}
        choices={ratings}
        value={p.rating_ceiling ?? ''}
        onChange={(v) => saveRules(v || null, p.daily_minutes)}
        note="A title with no age rating known here is shown only from a folder allowed below."
      />
      {roots.map((r) => (
        <ChoiceRow
          key={r.id}
          label={`${r.name || lastPart(r.path)}${r.kind === 'videos' ? ' (Videos)' : ''}`}
          choices={[
            { value: 'yes', label: 'Allowed' },
            { value: 'no', label: 'Not allowed' },
          ]}
          value={allowed.includes(r.id) ? 'yes' : 'no'}
          onChange={(v) => toggle(r.id, v === 'yes')}
        />
      ))}
      <ChoiceRow
        label="Watch time a day"
        choices={MINUTES}
        value={p.daily_minutes ? String(p.daily_minutes) : ''}
        onChange={(v) => saveRules(p.rating_ceiling, v ? Number(v) : null)}
        note="Counted only while something plays; a new day starts at 4 in the morning. When it runs out, what plays finishes and nothing new starts."
      />
      <FocusButton className="btn-secondary" onSelect={onClose}>
        Done
      </FocusButton>
    </div>
  );
}
