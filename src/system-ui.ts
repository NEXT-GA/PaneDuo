import { useEffect, useLayoutEffect } from 'react';
import { useApp } from './store';
import type { Settings } from './core/types';

export function surfaceMaterial({ widgetMaterial, diffusionStyle }: Pick<Settings, 'widgetMaterial' | 'diffusionStyle'>) {
  return widgetMaterial === 'diffused' && diffusionStyle === 'stepped' ? 'stepped' : widgetMaterial;
}

export function useSystemAppearance() {
  const { state } = useApp();
  const { theme, steppedPalette } = state.settings;
  const material = surfaceMaterial(state.settings);
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.material = material;
    dataset.steppedPalette = steppedPalette;
  }, [material, steppedPalette]);
  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.theme = theme === 'system' ? (system.matches ? 'dark' : 'light') : theme; };
    apply();
    system.addEventListener('change', apply);
    return () => system.removeEventListener('change', apply);
  }, [theme]);
}
