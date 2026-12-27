import { useContext } from 'react';
import { seed } from '../../packs/seed.js';
import { CommanderToggle } from '../../ui/CommanderToggle.js';
import { CommandersCtx } from './commanders-context.js';

export function CommanderSwitch() {
  const { on, toggle } = useContext(CommandersCtx);
  return <CommanderToggle on={on} onToggle={toggle} available={seed.tracks.length > 0} />;
}
