'use client';

import React, { useRef, useState } from 'react';
import { AlertCircle, Camera, CheckCircle2, Loader2, UploadCloud, X } from 'lucide-react';
import { uploadMediaFile } from '@/utils/upload';

const MIN_PHOTOS = 2;
const MAX_PHOTOS = 6;

interface ProfilePhotoSetupProps {
  onComplete: (photoUrls: string[]) => void | Promise<void>;
  isSaving?: boolean;
  errorMessage?: string;
}

export function ProfilePhotoSetup({
  onComplete,
  isSaving = false,
  errorMessage,
}: ProfilePhotoSetupProps) {
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFilesSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    setUploadError('');

    if (files.some((file) => !file.type.startsWith('image/'))) {
      setUploadError('Please choose image files only.');
      return;
    }

    if (files.length > MAX_PHOTOS - photoUrls.length) {
      setUploadError(`You can add up to ${MAX_PHOTOS} photos.`);
      return;
    }

    setIsUploading(true);
    try {
      for (const file of files) {
        const result = await uploadMediaFile(file, 'photos');
        if (!result.success || !result.publicUrl) {
          throw new Error(result.error || 'Could not upload a selected photo.');
        }
        setPhotoUrls((current) => [...current, result.publicUrl]);
      }
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Could not upload selected photos.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleComplete = () => {
    if (photoUrls.length < MIN_PHOTOS) {
      setUploadError(`Add at least ${MIN_PHOTOS} photos to continue.`);
      return;
    }
    void onComplete(photoUrls);
  };

  return (
    <div className="space-y-4 py-2 text-center">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-white">Add your photos</h2>
        <p className="mt-1 text-xs leading-relaxed text-gray-400">
          Add at least 2 photos so people can see you in Discover and when you match. You can add up to 6.
        </p>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={(event) => void handleFilesSelected(event)}
        className="hidden"
      />

      <div className="grid grid-cols-3 gap-2.5">
        {photoUrls.map((photoUrl, index) => (
          <div
            key={`${photoUrl}-${index}`}
            className="relative aspect-square overflow-hidden rounded-2xl border border-rose-500/50 bg-gray-900"
          >
            <img src={photoUrl} alt={`Selected profile photo ${index + 1}`} className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => setPhotoUrls((current) => current.filter((_, photoIndex) => photoIndex !== index))}
              disabled={isUploading || isSaving}
              aria-label={`Remove photo ${index + 1}`}
              className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/75 text-white transition hover:bg-rose-600 disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
        {photoUrls.length < MAX_PHOTOS && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={isUploading || isSaving}
            aria-label="Choose profile photos"
            className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-gray-600 bg-gray-900/70 text-gray-400 transition hover:border-rose-400 hover:text-white disabled:opacity-50"
          >
            {isUploading ? <Loader2 className="h-6 w-6 animate-spin text-rose-400" /> : <Camera className="h-6 w-6" />}
            <span className="text-[10px] font-semibold">{isUploading ? 'Uploading' : 'Add photos'}</span>
          </button>
        )}
      </div>

      <p className="text-[11px] font-semibold text-slate-400" aria-live="polite">
        {photoUrls.length}/{MAX_PHOTOS} photos · {Math.max(0, MIN_PHOTOS - photoUrls.length)} more required
      </p>

      {(uploadError || errorMessage) && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-left text-xs text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{uploadError || errorMessage}</span>
        </div>
      )}

      <button
        type="button"
        onClick={handleComplete}
        disabled={isSaving || isUploading || photoUrls.length < MIN_PHOTOS}
        className="flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-rose-600 to-pink-500 px-6 py-3.5 text-xs font-semibold tracking-wide text-white shadow-[0_6px_20px_rgba(225,29,72,0.35)] transition hover:shadow-[0_8px_25px_rgba(225,29,72,0.5)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isSaving ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Saving photos...</span>
          </>
        ) : (
          <>
            <UploadCloud className="h-4 w-4" />
            <span>Continue with {photoUrls.length} photos</span>
            <CheckCircle2 className="h-4 w-4" />
          </>
        )}
      </button>
    </div>
  );
}
