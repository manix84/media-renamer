import type { AudioLanguage } from './types';

export type AudioLanguageTone = 'success' | 'warning' | 'danger';

export interface AudioLanguagePresentation {
  label: string;
  tone: AudioLanguageTone;
  title: string;
}

function baseLanguage(code: string): string {
  return code.trim().toLocaleLowerCase().split(/[-_]/)[0];
}

export function audioLanguagePresentation(languages: AudioLanguage[] | undefined, preferredLanguage: string): AudioLanguagePresentation {
  if (!languages?.length) return {
    label: 'Audio: Unknown',
    tone: 'warning',
    title: 'No audio language metadata was found for this file.',
  };

  const preferred = baseLanguage(preferredLanguage);
  const match = languages.find((language) => language.code2 === preferred || language.code3 === preferred);
  if (match) return {
    label: `Audio: ${match.name}`,
    tone: 'success',
    title: `${match.name} audio matches your preferred language.`,
  };

  const primary = languages[0];
  return {
    label: `Audio: ${primary.name}`,
    tone: 'danger',
    title: `${primary.name} is the primary audio language. No audio track matches your preferred language.`,
  };
}
