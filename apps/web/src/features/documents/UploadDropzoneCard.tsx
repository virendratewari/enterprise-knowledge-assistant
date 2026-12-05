import { FileUp, Lock, Sparkles, UploadCloud, X } from "lucide-react";
import { useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";

const ALLOWED_EXTENSIONS = [".pdf", ".docx", ".txt"] as const;
const MAX_SIZE_BYTES = 10 * 1024 * 1024;

export interface UploadSubmission {
  file: File;
  title: string;
  isRestricted: boolean;
}

interface UploadDropzoneCardProps {
  onUpload: (submission: UploadSubmission) => Promise<void>;
  uploading: boolean;
  disabled?: boolean;
}

function validateClientFile(file: File): string | null {
  const dotIdx = file.name.lastIndexOf(".");
  const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : "";
  if (!ALLOWED_EXTENSIONS.includes(ext as (typeof ALLOWED_EXTENSIONS)[number])) {
    return "Unsupported file format. Please choose a .pdf, .docx, or .txt file.";
  }
  if (file.size === 0) {
    return "The selected file is empty (0 bytes).";
  }
  if (file.size > MAX_SIZE_BYTES) {
    return "File exceeds the 10 MB upload limit.";
  }
  return null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function UploadDropzoneCard({ onUpload, uploading, disabled }: UploadDropzoneCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [isRestricted, setIsRestricted] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);

  function handleFileSelection(file: File | undefined) {
    if (!file) {
      return;
    }
    const validationError = validateClientFile(file);
    if (validationError) {
      setClientError(validationError);
      setSelectedFile(null);
      return;
    }
    setClientError(null);
    setSelectedFile(file);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, ""));
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    handleFileSelection(event.target.files?.[0]);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!disabled && !uploading) {
      setIsDragging(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (disabled || uploading) {
      return;
    }
    handleFileSelection(event.dataTransfer.files?.[0]);
  }

  function clearSelection() {
    setSelectedFile(null);
    setTitle("");
    setClientError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFile || uploading || disabled) {
      return;
    }
    setClientError(null);
    try {
      await onUpload({
        file: selectedFile,
        title: title.trim(),
        isRestricted,
      });
      clearSelection();
      setIsRestricted(false);
    } catch (err) {
      setClientError(err instanceof Error ? err.message : "Upload failed");
    }
  }

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="rounded-2xl border border-white/10 bg-[#121726] p-5 shadow-[0_18px_40px_rgba(0,0,0,0.35)]"
    >
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex flex-col gap-4 rounded-xl border border-dashed p-5 transition ${
          isDragging
            ? "border-indigo-400 bg-indigo-500/10"
            : "border-white/15 bg-[#0f1422] hover:border-indigo-400/50"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30">
              <UploadCloud className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Upload Knowledge Document</h2>
              <p className="text-xs text-slate-400">
                Drag and drop or select a <span className="text-slate-200">.pdf</span>,{" "}
                <span className="text-slate-200">.docx</span>, or{" "}
                <span className="text-slate-200">.txt</span> file (max 10 MB).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
              onChange={handleInputChange}
              aria-label="Choose document file"
              className="sr-only"
              id="document-file-input"
              disabled={uploading || disabled}
            />
            <label
              htmlFor="document-file-input"
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-[#181f33] px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-indigo-400/40 hover:bg-[#1f2740]"
            >
              <FileUp className="h-4 w-4 text-indigo-300" />
              Browse file
            </label>
          </div>
        </div>

        {selectedFile && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-slate-100">
              <span className="font-medium">{selectedFile.name}</span>
              <span className="text-slate-400">({formatBytes(selectedFile.size)})</span>
            </div>
            <button
              type="button"
              onClick={clearSelection}
              aria-label="Clear selected file"
              className="rounded p-1 text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-[240px] flex-1 flex-wrap items-center gap-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Document title (optional)"
            aria-label="Document title"
            disabled={uploading || disabled}
            className="min-w-[220px] flex-1 rounded-lg border border-white/10 bg-[#0e1320] px-3.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
          />

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-[#171d30] px-3 py-2 text-xs font-medium text-slate-300 select-none hover:border-white/20">
            <input
              type="checkbox"
              checked={isRestricted}
              onChange={(e) => setIsRestricted(e.target.checked)}
              disabled={uploading || disabled}
              className="h-3.5 w-3.5 accent-indigo-500"
            />
            <Lock className="h-3.5 w-3.5 text-slate-400" />
            Restricted access
          </label>
        </div>

        <button
          type="submit"
          disabled={!selectedFile || uploading || disabled}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#5b6cfa] to-[#6e56cf] px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Sparkles className="h-4 w-4" />
          {uploading ? "Uploading & Indexing..." : "Upload & Index"}
        </button>
      </div>

      {clientError && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
        >
          {clientError}
        </div>
      )}
    </form>
  );
}
