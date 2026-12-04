export interface PickedFile { name: string; bytes: Uint8Array }

export interface FilePickerProps {
  label: string;
  maxBytes: number;
  accept?: string;
  disabled?: boolean;
  onPickStart?: () => void;
  onPick: (file: PickedFile) => void | Promise<void>;
  onError: (error: Error) => void;
}
