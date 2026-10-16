/**
 * 冲突解决对话框:云端有他人更新 vs 本地有未推送修改,用户选择保留哪边(Task 23)。
 */
import type React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useCloudStore } from "../../state/cloudStore";
import { resolveConflict } from "../../platform/cloudSyncBridge";

export function ConflictDialog(): React.ReactElement {
  const conflict = useCloudStore((s) => s.conflict);
  return (
    <Dialog.Root open={conflict !== null} onOpenChange={(o) => { if (!o) useCloudStore.setState({ conflict: null }); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="vl-dialog-overlay" />
        <Dialog.Content className="vl-dialog" style={{ width: 400 }} aria-describedby={undefined}>
          <Dialog.Title className="text-sm font-semibold">云端版本冲突</Dialog.Title>
          <p className="mt-2 text-xs vl-settings-hint">
            云端有协作者的新修改,而本地也有你的未推送修改。请选择保留哪一方(另一方将被覆盖)。
          </p>
          <div className="mt-4 flex justify-end gap-2 text-xs">
            <button className="vl-btn" onClick={() => void resolveConflict("cloud")}>
              采用云端版本
            </button>
            <button className="vl-btn" onClick={() => void resolveConflict("local")}>
              保留我的修改
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
