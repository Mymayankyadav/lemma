import {useEffect} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {Link} from 'react-router';
import {ChevronRight} from 'lucide-react';
import {chooseForSession, chosenColours, effectiveColours} from '../../../app/v7/subjectColours';
import {getMode} from '../../../data/mode';
import type {Settings, Subject as DataSubject} from '../../../data/types';
import {Emblem} from '../../../ui/v7/Emblem';
import {SubjectMark, subjectClass, subjects as kitSubjects, type Subject} from '../../../ui/v7/Subject';
import {Banner, Chip, useSnackbar} from '../../../ui/v8';
import {kitSubject, setChosenSubjects} from '../../atlas/v7/model';
import {SettingText, SettingsGroup} from './SettingControls';
import {restoreChangedSettings, settingsValuesEqual, useSettingsAutoSave} from './useSettingsAutoSave';
import {useSettingsUiEditor} from './settingsUi';
import {useSettingsOwnerMutation, writeOwnerSubject} from './settingsOwnerWrite';

export function subjectColour(subject: DataSubject, settings: Settings) {
  const colours = getMode() === 'demo' ? effectiveColours(settings.ui) : chosenColours(settings.ui);
  return colours[subject.id] ?? kitSubject(subject.name);
}

export function subjectSettingsHref(id: string, setting?: string) {
  const params = new URLSearchParams({section: 'subjects', subject: id});
  if (setting) params.set('setting', setting);
  return `/settings?${params}`;
}

function SubjectEditor({subject, settings, rows, account}: {
  subject: DataSubject; settings: Settings; rows: readonly DataSubject[]; account: ReturnType<typeof useSettingsUiEditor>;
}) {
  const cache = useQueryClient(), snackbar = useSnackbar();
  const edit = useSettingsOwnerMutation(writeOwnerSubject, () => Promise.all(['subjects','projects','atlas']
    .map(prefix => cache.invalidateQueries({queryKey: [prefix]}))));
  const original = {name: subject.name, glyph: subject.glyph};
  const {value, save} = useSettingsAutoSave({
    value: original, equal: settingsValuesEqual, restore: restoreChangedSettings,
    persist: async (next, previous) => {
      const patch = next.name !== previous.name ? {name: next.name} : {glyph: next.glyph};
      await edit.mutateAsync({id: subject.id, patch});
    },
  });
  const demo = getMode() === 'demo';
  const example = useSettingsAutoSave({value: subjectColour(subject, settings),
    persist: colour => chooseForSession(subject.id, colour, settings.ui, rows)});
  const selectedColour = demo ? example.value : subjectColour(subject, settings);
  const colourReady = demo || (!account.isPending && !account.isError);

  function chooseColour(colour: Subject) {
    if (colour === selectedColour || !colourReady) return;
    if (demo) void example.save(colour);
    else void account.save(current => {
      const colours = current.subjectColours;
      return {...current, subjectColours: {...(colours && typeof colours === 'object' && !Array.isArray(colours) ? colours : {}), [subject.id]: colour}};
    });
  }

  function saveText(key: 'name' | 'glyph', input: string) {
    const next = input.trim(), length = Array.from(next).length;
    if (!length || length > (key === 'glyph' ? 2 : 40)) {
      snackbar.show({message: key === 'glyph' ? 'Enter a glyph with one or two characters.' : 'Enter a subject name of up to 40 characters.'});
      return Promise.resolve(false);
    }
    return save(current => ({...current, [key]: next}));
  }

  const taken = new Set(rows.filter(row => row.id !== subject.id).map(row => subjectColour(row, settings)));
  return <div className="v7-settings-body" data-setting-id={`subject-${subject.id}`}>
    <div className={'v7-subject-preview '+subjectClass(selectedColour)} aria-label="Subject emblem">
      <Emblem subject={selectedColour} seed={'subject-'+subject.id} size={72} animate={false} />
      <span className="v7-tag"><span aria-hidden="true">{value.glyph}</span><span>{value.name}</span></span>
    </div>
    <SettingsGroup title="Subject details">
      <SettingText label="Name" id="subject-name" value={value.name} maxLength={80} onSave={input => saveText('name', input)} />
      <SettingText label="Glyph" id="subject-glyph" value={value.glyph} maxLength={4} onSave={input => saveText('glyph', input)} />
      <div className="settings-subject-glyphs" aria-label="Suggested glyphs">
        {['λ', '∫', 'τ', 'μ', 'Σ'].map(glyph => <Chip key={glyph} selected={value.glyph === glyph}
          aria-label={`Use ${glyph}`} onClick={() => {void saveText('glyph', glyph);}}>{glyph}</Chip>)}
      </div>
    </SettingsGroup>
    <SettingsGroup title="Colour and emblem" id="subject-colour">
      {!demo && account.isError && <Banner kind="error" title="Could not load subject colours" onRetry={() => void account.refetch()}/>}
      <div className="settings-subject-colours">
        {kitSubjects.map((colour: Subject) => <Chip key={colour} selected={selectedColour === colour} disabled={!colourReady}
          aria-label={colour+(taken.has(colour) ? ' · in use by another subject' : '')}
          className={subjectClass(colour)} onClick={() => chooseColour(colour)}>
          <SubjectMark subject={colour} /><span>{colour}</span>
        </Chip>)}
      </div>
    </SettingsGroup>
  </div>;
}

export function Subjects({settings, rows, selected}: {settings: Settings; rows: readonly DataSubject[]; selected?: DataSubject}) {
  const account = useSettingsUiEditor();
  const demo = getMode() === 'demo';
  const hydrated = demo ? settings : {...settings, ui: account.ui};
  useEffect(() => {
    if (demo || account.isPending || account.isError) return;
    const colours = chosenColours(account.ui);
    setChosenSubjects(new Map(rows.filter(row => colours[row.id]).map(row => [row.name, colours[row.id]])));
  }, [demo, account.isPending, account.isError, account.ui, rows]);
  if (selected) return <SubjectEditor key={selected.id} subject={selected} settings={hydrated} rows={rows} account={account} />;
  if (!rows.length) return <div className="v7-settings-body"><p>No subjects yet.</p>
    <Link className="v8-control v8-action-button" to="/projects/new">Start a new path</Link></div>;
  return <ul className="v7-settings-card v7-subject-rows" data-setting-id="subjects-list">
    {rows.map(subject => {
      const colour = subjectColour(subject, hydrated);
      return <li key={subject.id} data-setting-id={`subject-${subject.id}`}><Link to={subjectSettingsHref(subject.id)}
        className={'v7-settings-row '+subjectClass(colour)}>
        <span className="v7-subject-dot" aria-hidden="true"><SubjectMark subject={colour} /></span>
        <span><strong>{subject.name}</strong><small>{colour} · {subject.glyph}</small></span><ChevronRight aria-hidden="true" />
      </Link></li>;
    })}
  </ul>;
}
