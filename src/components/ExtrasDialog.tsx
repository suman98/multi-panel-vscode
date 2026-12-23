import { Modal } from "./Modal";
import { ShortcutRunner } from "./ShortcutRunner";

/** Home for features that aren't about any one project. Each is a section. */
export function ExtrasDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal titleId="extras-title" title="Extras" onClose={onClose}>
      <ShortcutRunner />
    </Modal>
  );
}
