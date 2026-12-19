import { describe, expect, it } from 'vitest';
import { audioLanguagePresentation } from './audioLanguagePresentation';

const english = { name: 'English', code3: 'eng', code2: 'en' };
const japanese = { name: 'Japanese', code3: 'jpn', code2: 'ja' };

describe('audio language presentation', () => {
  it('warns when the audio language is unknown', () => {
    expect(audioLanguagePresentation(undefined, 'en')).toMatchObject({ label: 'Audio: Unknown', tone: 'warning' });
  });

  it('shows the preferred language even when it is not primary', () => {
    expect(audioLanguagePresentation([japanese, english], 'en-GB')).toMatchObject({ label: 'Audio: English', tone: 'success' });
  });

  it('shows the primary language in red when no track matches the preference', () => {
    expect(audioLanguagePresentation([japanese, { name: 'French', code3: 'fra', code2: 'fr' }], 'en')).toMatchObject({ label: 'Audio: Japanese', tone: 'danger' });
  });
});
