'use client';

import React, { ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  ImageIcon,
  AudioLines,
  Mic,
  MicOff,
  Music2,
  Pause,
  Play,
  Settings2,
  Square,
  Video,
  VideoOff,
  Volume2,
  X,
} from 'lucide-react';
import { useLocalParticipant, useTrackToggle } from '@livekit/components-react';
import {
  AudioPresets,
  LocalAudioTrack,
  LocalVideoTrack,
  Track,
} from 'livekit-client';
import type { BackgroundProcessorWrapper } from '@livekit/track-processors';

type BackgroundMode = 'original' | 'green' | 'image';

interface MusicPlayback {
  audio: HTMLAudioElement;
  audioContext: AudioContext;
  gain: GainNode;
  mediaTrack: MediaStreamTrack;
  objectUrl: string;
  source: MediaElementAudioSourceNode;
}

const greenBackgroundImage = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="100%" height="100%" fill="#00ff00"/></svg>'
)}`;

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function LiveEventHostControls({
  floating = false,
  controlsVisible = true,
}: {
  floating?: boolean;
  controlsVisible?: boolean;
}) {
  const { cameraTrack, localParticipant, microphoneTrack } = useLocalParticipant();
  const { toggle: toggleCamera, enabled: cameraEnabled } = useTrackToggle({
    source: Track.Source.Camera,
  });
  const { toggle: toggleMicrophone, enabled: microphoneEnabled } = useTrackToggle({
    source: Track.Source.Microphone,
  });
  const camera = cameraTrack?.videoTrack;
  const localCamera = camera instanceof LocalVideoTrack ? camera : null;
  const microphone = microphoneTrack?.audioTrack;
  const backgroundProcessorRef = useRef<BackgroundProcessorWrapper | null>(null);
  const backgroundImageUrlRef = useRef<string | null>(null);
  const musicRef = useRef<MusicPlayback | null>(null);
  const musicInputRef = useRef<HTMLInputElement | null>(null);
  const backgroundInputRef = useRef<HTMLInputElement | null>(null);
  const [backgroundMode, setBackgroundMode] = useState<BackgroundMode>('original');
  const [backgroundFileName, setBackgroundFileName] = useState('');
  const [backgroundBusy, setBackgroundBusy] = useState(false);
  const [backgroundError, setBackgroundError] = useState<string | null>(null);
  const [musicFileName, setMusicFileName] = useState('');
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [musicBusy, setMusicBusy] = useState(false);
  const [musicVolume, setMusicVolume] = useState(0.35);
  const [musicError, setMusicError] = useState<string | null>(null);
  const [voiceClarityEnabled, setVoiceClarityEnabled] = useState(true);
  const [voiceClarityBusy, setVoiceClarityBusy] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const controlButtonClass = floating
    ? 'flex h-9 w-9 items-center justify-center rounded-full border text-xs font-semibold transition lg:h-auto lg:w-auto lg:rounded-xl lg:px-3 lg:py-2'
    : 'rounded-xl border px-3 py-2 text-xs font-semibold transition';

  useEffect(() => {
    if (!isSettingsOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsSettingsOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSettingsOpen]);

  useEffect(() => {
    return () => {
      const processor = backgroundProcessorRef.current;
      if (!processor || !localCamera) return;

      backgroundProcessorRef.current = null;
      void localCamera.stopProcessor().catch((error: unknown) => {
        console.error('[Live Event Background Cleanup Error]:', error);
      });
    };
  }, [localCamera]);

  useEffect(() => {
    return () => {
      const playback = musicRef.current;
      if (playback) {
        musicRef.current = null;
        playback.audio.pause();
        playback.audio.removeAttribute('src');
        playback.audio.load();
        playback.source.disconnect();
        playback.gain.disconnect();
        playback.mediaTrack.stop();
        URL.revokeObjectURL(playback.objectUrl);
        if (playback.audioContext.state !== 'closed') {
          void playback.audioContext.close().catch((error: unknown) => {
            console.error('[Live Event Music Cleanup Error]:', error);
          });
        }
      }

      if (backgroundImageUrlRef.current) {
        URL.revokeObjectURL(backgroundImageUrlRef.current);
        backgroundImageUrlRef.current = null;
      }
    };
  }, []);

  const releaseMusic = useCallback(async (playback: MusicPlayback) => {
    let releaseError: unknown;
    try {
      await localParticipant.unpublishTrack(playback.mediaTrack);
    } catch (error) {
      releaseError = error;
    }

    playback.audio.pause();
    playback.audio.removeAttribute('src');
    playback.source.disconnect();
    playback.gain.disconnect();
    playback.mediaTrack.stop();
    URL.revokeObjectURL(playback.objectUrl);
    if (playback.audioContext.state !== 'closed') {
      try {
        await playback.audioContext.close();
      } catch (error) {
        releaseError ??= error;
      }
    }

    if (releaseError) throw releaseError;
  }, [localParticipant]);

  const stopMusic = async () => {
    const playback = musicRef.current;
    if (!playback) return;

    musicRef.current = null;
    setMusicBusy(true);
    setMusicError(null);
    try {
      await releaseMusic(playback);
    } catch (error) {
      setMusicError(getErrorMessage(error, 'Could not stop background music cleanly.'));
    } finally {
      setMusicFileName('');
      setMusicPlaying(false);
      setMusicBusy(false);
    }
  };

  const startMusic = async (file: File) => {
    if (file.type && !file.type.startsWith('audio/')) {
      setMusicError('Choose a supported audio file.');
      return;
    }

    setMusicBusy(true);
    setMusicError(null);
    if (musicRef.current) await stopMusic();

    let playback: MusicPlayback | null = null;
    let objectUrl: string | null = null;
    let audio: HTMLAudioElement | null = null;
    let audioContext: AudioContext | null = null;
    let source: MediaElementAudioSourceNode | null = null;
    let gain: GainNode | null = null;
    let mediaTrack: MediaStreamTrack | null = null;
    try {
      objectUrl = URL.createObjectURL(file);
      audio = new Audio(objectUrl);
      audio.loop = true;
      audioContext = new AudioContext();
      source = audioContext.createMediaElementSource(audio);
      gain = audioContext.createGain();
      const destination = audioContext.createMediaStreamDestination();
      gain.gain.value = musicVolume;
      source.connect(gain);
      gain.connect(destination);
      gain.connect(audioContext.destination);

      [mediaTrack] = destination.stream.getAudioTracks();
      if (!mediaTrack) throw new Error('Could not create a music audio track.');

      playback = { audio, audioContext, gain, mediaTrack, objectUrl, source };
      musicRef.current = playback;

      await audioContext.resume();
      await audio.play();
      await localParticipant.publishTrack(mediaTrack, {
        name: 'background-music',
        source: Track.Source.Unknown,
        audioPreset: AudioPresets.music,
      });

      setMusicFileName(file.name);
      setMusicPlaying(true);
    } catch (error) {
      if (playback && musicRef.current === playback) {
        musicRef.current = null;
        try {
          await releaseMusic(playback);
        } catch (cleanupError) {
          console.error('[Live Event Music Start Cleanup Error]:', cleanupError);
        }
      } else {
        audio?.pause();
        source?.disconnect();
        gain?.disconnect();
        mediaTrack?.stop();
        if (audio) {
          audio.removeAttribute('src');
          audio.load();
        }
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        if (audioContext && audioContext.state !== 'closed') {
          try {
            await audioContext.close();
          } catch (cleanupError) {
            console.error('[Live Event Music Start Cleanup Error]:', cleanupError);
          }
        }
      }
      setMusicError(getErrorMessage(error, 'Could not play this audio file.'));
    } finally {
      setMusicBusy(false);
    }
  };

  const handleMusicFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file) void startMusic(file);
  };

  const toggleMusic = async () => {
    const playback = musicRef.current;
    if (!playback) return;

    setMusicError(null);
    try {
      if (playback.audio.paused) {
        await playback.audioContext.resume();
        await playback.audio.play();
        setMusicPlaying(true);
      } else {
        playback.audio.pause();
        setMusicPlaying(false);
      }
    } catch (error) {
      setMusicError(getErrorMessage(error, 'Could not control background music.'));
    }
  };

  const updateBackground = async (mode: BackgroundMode, imagePath?: string) => {
    setBackgroundBusy(true);
    setBackgroundError(null);
    try {
      if (mode === 'original' && !backgroundProcessorRef.current) {
        setBackgroundMode('original');
        return true;
      }

      if (!localCamera) throw new Error('The camera is not ready yet.');

      let processor = backgroundProcessorRef.current;
      if (!processor) {
        const { BackgroundProcessor, supportsBackgroundProcessors } = await import('@livekit/track-processors');
        if (!supportsBackgroundProcessors()) {
          throw new Error('Background effects are not supported by this browser.');
        }

        processor = BackgroundProcessor({ mode: 'disabled', temporalSmoothing: true });
        await localCamera.setProcessor(processor);
        backgroundProcessorRef.current = processor;
      }

      if (mode === 'original') {
        await processor.switchTo({ mode: 'disabled' });
      } else {
        const path = mode === 'green' ? greenBackgroundImage : imagePath;
        if (!path) throw new Error('Choose a background image first.');
        await processor.switchTo({ mode: 'virtual-background', imagePath: path });
      }
      setBackgroundMode(mode);
      return true;
    } catch (error) {
      setBackgroundError(getErrorMessage(error, 'Could not update the camera background.'));
      return false;
    } finally {
      setBackgroundBusy(false);
    }
  };

  const handleBackgroundFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setBackgroundError('Choose an image file for the background.');
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const applied = await updateBackground('image', objectUrl);
    if (!applied) {
      URL.revokeObjectURL(objectUrl);
      return;
    }

    if (backgroundImageUrlRef.current) {
      URL.revokeObjectURL(backgroundImageUrlRef.current);
    }
    backgroundImageUrlRef.current = objectUrl;
    setBackgroundFileName(file.name);
  };

  const toggleVoiceClarity = async () => {
    if (!(microphone instanceof LocalAudioTrack)) {
      setVoiceError('The microphone is not ready yet.');
      return;
    }

    const enabled = !voiceClarityEnabled;
    setVoiceClarityBusy(true);
    setVoiceError(null);
    try {
      await microphone.applyConstraints({
        autoGainControl: enabled,
        echoCancellation: enabled,
        noiseSuppression: enabled,
        voiceIsolation: enabled,
      });
      setVoiceClarityEnabled(enabled);
    } catch (error) {
      setVoiceError(getErrorMessage(error, 'Could not update microphone clarity settings.'));
    } finally {
      setVoiceClarityBusy(false);
    }
  };

  return (
    <div className={floating
      ? `pointer-events-none absolute inset-0 z-20 transition-opacity duration-200 ${controlsVisible ? 'opacity-100' : 'opacity-0'} lg:static lg:pointer-events-auto lg:opacity-100`
      : 'space-y-3'}>
      <div className={floating
        ? `absolute right-3 top-[calc(env(safe-area-inset-top)+6rem)] flex flex-col items-center gap-1.5 rounded-2xl border border-white/10 bg-black/50 p-1.5 shadow-lg backdrop-blur-md lg:static lg:flex-row lg:flex-wrap lg:items-center lg:gap-2 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:backdrop-blur-none ${controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'} lg:pointer-events-auto`
        : 'flex flex-wrap items-center gap-2'}>
        <button
          onClick={() => void toggleMicrophone()}
          aria-label={microphoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
          className={`${controlButtonClass} ${
            microphoneEnabled
              ? 'border-white/10 bg-white/[0.06] text-white hover:bg-white/10'
              : 'border-rose-500/30 bg-rose-500/15 text-rose-200'
          }`}
        >
          {microphoneEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
        </button>
        <button
          onClick={() => void toggleCamera()}
          aria-label={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}
          className={`${controlButtonClass} ${
            cameraEnabled
              ? 'border-white/10 bg-white/[0.06] text-white hover:bg-white/10'
              : 'border-rose-500/30 bg-rose-500/15 text-rose-200'
          }`}
        >
          {cameraEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={() => void toggleVoiceClarity()}
          disabled={voiceClarityBusy || !(microphone instanceof LocalAudioTrack)}
          aria-pressed={voiceClarityEnabled}
          aria-label={voiceClarityEnabled ? 'Turn voice clarity off' : 'Turn voice clarity on'}
          className={`${controlButtonClass} disabled:opacity-50 ${
            voiceClarityEnabled
              ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
              : 'border-white/10 bg-white/[0.06] text-slate-300'
          }`}
        >
          {floating ? (
            <AudioLines className="h-4 w-4" />
          ) : (
            <>
              <span className="sm:hidden">{voiceClarityEnabled ? 'Voice on' : 'Voice off'}</span>
              <span className="hidden sm:inline">{voiceClarityEnabled ? 'Voice clarity on' : 'Voice clarity off'}</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={() => setIsSettingsOpen(true)}
          aria-expanded={isSettingsOpen}
          aria-label="Open live settings"
          title="Live settings"
          className={`${controlButtonClass} flex items-center gap-2 border-white/10 bg-white/[0.06] text-slate-200 hover:bg-white/10`}
        >
          <Settings2 className="h-4 w-4" />
          <span className="hidden sm:inline">Settings</span>
        </button>
      </div>

      {isSettingsOpen && (
        <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/80 backdrop-blur-sm"
            onClick={() => setIsSettingsOpen(false)}
            aria-label="Close live settings"
          />
          <section
            id="live-event-settings"
            role="dialog"
            aria-modal="true"
            aria-labelledby="live-event-settings-title"
            className="relative z-10 max-h-full w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-[#0A0D17] p-4 shadow-2xl sm:p-5"
          >
            <header className="mb-4 flex items-center justify-between gap-3">
              <h3 id="live-event-settings-title" className="text-sm font-bold text-white">Live settings</h3>
              <button
                type="button"
                onClick={() => setIsSettingsOpen(false)}
                aria-label="Close live settings"
                autoFocus
                className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="grid gap-3 sm:grid-cols-2">
              <section className="space-y-2 rounded-xl border border-white/10 bg-white/[0.025] p-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Music2 className="h-4 w-4 text-rose-300" />
                  <span>Background music</span>
                </div>
                <input
                  ref={musicInputRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={handleMusicFileChange}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => musicInputRef.current?.click()}
                    disabled={musicBusy}
                    className="rounded-lg border border-white/10 px-3 py-2 text-[11px] font-semibold text-slate-200 hover:bg-white/[0.06] disabled:opacity-50"
                  >
                    Choose audio
                  </button>
                  {musicFileName && (
                    <>
                      <span className="max-w-32 truncate text-[10px] text-slate-400" title={musicFileName}>
                        {musicFileName}
                      </span>
                      <button
                        type="button"
                        onClick={() => void toggleMusic()}
                        disabled={musicBusy}
                        aria-label={musicPlaying ? 'Pause background music' : 'Resume background music'}
                        className="rounded-lg border border-white/10 p-2 text-slate-200 hover:bg-white/[0.06] disabled:opacity-50"
                      >
                        {musicPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => void stopMusic()}
                        disabled={musicBusy}
                        aria-label="Stop background music"
                        className="rounded-lg border border-white/10 p-2 text-slate-200 hover:bg-white/[0.06] disabled:opacity-50"
                      >
                        <Square className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
                {musicFileName && (
                  <label className="flex items-center gap-2 text-[10px] text-slate-400">
                    <Volume2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="sr-only">Music volume</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={musicVolume}
                      onChange={(event) => {
                        const volume = Number(event.currentTarget.value);
                        setMusicVolume(volume);
                        if (musicRef.current) musicRef.current.gain.gain.value = volume;
                      }}
                      aria-label="Music volume"
                      className="w-full accent-rose-400"
                    />
                  </label>
                )}
                <p className="text-[10px] text-slate-500">Plays to viewers; the file itself stays on your device.</p>
                {musicError && <p role="alert" className="text-[10px] text-rose-300">{musicError}</p>}
              </section>

              <section className="space-y-2 rounded-xl border border-white/10 bg-white/[0.025] p-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <ImageIcon className="h-4 w-4 text-rose-300" />
                  <span>Camera background</span>
                </div>
                <input
                  ref={backgroundInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event) => void handleBackgroundFileChange(event)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void updateBackground('original')}
                    disabled={!localCamera || backgroundBusy}
                    aria-pressed={backgroundMode === 'original'}
                    className={`rounded-lg border px-3 py-2 text-[11px] font-semibold disabled:opacity-50 ${
                      backgroundMode === 'original'
                        ? 'border-rose-400/40 bg-rose-500/10 text-rose-200'
                        : 'border-white/10 text-slate-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    Original
                  </button>
                  <button
                    type="button"
                    onClick={() => void updateBackground('green')}
                    disabled={!localCamera || backgroundBusy}
                    aria-pressed={backgroundMode === 'green'}
                    className={`rounded-lg border px-3 py-2 text-[11px] font-semibold disabled:opacity-50 ${
                      backgroundMode === 'green'
                        ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200'
                        : 'border-white/10 text-slate-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    Green screen
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const imagePath = backgroundImageUrlRef.current;
                      if (imagePath) void updateBackground('image', imagePath);
                    }}
                    disabled={!localCamera || backgroundBusy || !backgroundFileName}
                    aria-pressed={backgroundMode === 'image'}
                    className={`rounded-lg border px-3 py-2 text-[11px] font-semibold disabled:opacity-50 ${
                      backgroundMode === 'image'
                        ? 'border-rose-400/40 bg-rose-500/10 text-rose-200'
                        : 'border-white/10 text-slate-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    Use uploaded image
                  </button>
                  <button
                    type="button"
                    onClick={() => backgroundInputRef.current?.click()}
                    disabled={!localCamera || backgroundBusy}
                    className="rounded-lg border border-white/10 px-3 py-2 text-[11px] font-semibold text-slate-300 hover:bg-white/[0.06] disabled:opacity-50"
                  >
                    Upload image
                  </button>
                </div>
                {backgroundFileName && (
                  <p className="truncate text-[10px] text-slate-400" title={backgroundFileName}>
                    Using {backgroundFileName}
                  </p>
                )}
                <p className="text-[10px] text-slate-500">
                  Background processing runs on your device and loads when selected.
                </p>
                {backgroundError && <p role="alert" className="text-[10px] text-rose-300">{backgroundError}</p>}
              </section>
            </div>
          </section>
        </div>
      )}

      {voiceError && <p role="alert" className="text-[10px] text-rose-300">{voiceError}</p>}
    </div>
  );
}
