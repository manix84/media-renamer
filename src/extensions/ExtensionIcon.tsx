import { mdiAnimationPlayOutline, mdiHomeAssistant, mdiPuzzleOutline, mdiTagCheckOutline } from '@mdi/js';

const paths = new Map([
  ['mdi:animation-play-outline', mdiAnimationPlayOutline],
  ['mdi:home-assistant', mdiHomeAssistant],
  ['mdi:tag-check-outline', mdiTagCheckOutline],
  ['mdi:puzzle-outline', mdiPuzzleOutline],
]);

export function ExtensionIcon({ name }: { name?: string }) {
  return <svg className="extension-card-icon" width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d={paths.get(name ?? '') ?? mdiPuzzleOutline}/>
  </svg>;
}
