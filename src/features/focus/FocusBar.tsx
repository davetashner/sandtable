import { useViewStateControls } from '../../engine/ClockContext.js';
import { seed } from '../../packs/seed.js';
import { Breadcrumb } from '../../ui/Breadcrumb.js';
import { useFocus } from '../view/view.js';

export function FocusBar() {
  const focus = useFocus();
  const controls = useViewStateControls();
  return (
    <Breadcrumb
      campaignTitle={seed.pack.title}
      battles={seed.battles}
      focus={focus}
      onEnter={(id) => controls?.setFocus(id)}
      onExit={() => controls?.setFocus(undefined)}
    />
  );
}
