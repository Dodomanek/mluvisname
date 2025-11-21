
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
/**
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { useCallback, useEffect, useMemo, useRef, useState, MutableRefObject } from 'react';
import { GenAILiveClient } from '../../lib/genai-live-client';
import { LiveConnectConfig } from '@google/genai';
import { AudioStreamer } from '../../lib/audio-streamer';
import { AudioRecorder } from '../../lib/audio-recorder'; // Import needed for type
import { audioContext } from '../../lib/utils';
import VolMeterWorket from '../../lib/worklets/vol-meter';
import { DEFAULT_LIVE_API_MODEL } from '../../lib/constants';
import { AmbienceType, VoiceEffect } from '../../lib/presets/agents';

export type UseLiveApiResults = {
  client: GenAILiveClient;
  setConfig: (config: LiveConnectConfig) => void;
  config: LiveConnectConfig;

  connect: () => Promise<void>;
  disconnect: () => void;
  connected: boolean;

  isGenerating: boolean;
  volume: number;
  setVoiceEffect: (effect: VoiceEffect) => void;
  setAmbience: (ambience: AmbienceType) => void;
  
  analyser?: AnalyserNode;
  downloadAudio: () => void;
  userVolumeRef: MutableRefObject<number>; 
  mockUserAudio: (speed?: number) => void; // New function exposed
  recorderRef: MutableRefObject<AudioRecorder | null>; // Exposed for advanced access if needed
};

export function useLiveApi({
  model = DEFAULT_LIVE_API_MODEL,
}: {
  model?: string;
}): UseLiveApiResults {
  const client = useMemo(() => new GenAILiveClient(model), [model]);

  const audioStreamerRef = useRef<AudioStreamer | null>(null);
  // We need to access the recorder instance to get the buffer
  // Note: AudioRecorder is instantiated in ControlTray usually, but we need a way to access its buffer.
  // Actually, the cleanest way without refactoring the whole app structure is to move AudioRecorder instantiation 
  // here OR make ControlTray pass the recorder instance up.
  // HOWEVER, ControlTray uses `useLiveApi` context. 
  // FIX: The cleanest architecture in this existing app is to instantiate AudioRecorder *inside* the context provider or hook
  // but `ControlTray` currently instantiates it.
  // To make this work without massive refactor: We will create a ref here that can be populated by ControlTray 
  // or simply move Recorder ownership to this hook. 
  // Moving Recorder ownership to useLiveApi makes the most sense for a "Platform" capability like Echo Terror.
  
  const recorderRef = useRef<AudioRecorder | null>(null);

  const [volume, setVolume] = useState(0);
  const [connected, setConnected] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [config, setConfig] = useState<LiveConnectConfig>({});
  const [analyser, setAnalyser] = useState<AnalyserNode | undefined>(undefined);

  // Ref to track user input volume for interruption logic
  const userVolumeRef = useRef(0);

  // Effect 1: Initialize AudioStreamer once.
  useEffect(() => {
    if (!audioStreamerRef.current) {
      audioContext({ id: 'audio-out' }).then((audioCtx: AudioContext) => {
        audioStreamerRef.current = new AudioStreamer(audioCtx);
        setAnalyser(audioStreamerRef.current.analyser); 
        
        audioStreamerRef.current
          .addWorklet<any>('vumeter-out', VolMeterWorket, (ev: any) => {
            setVolume(ev.data.volume);
          })
          .then(() => {
            // Successfully added worklet
          })
          .catch(err => {
            console.error('Error adding worklet:', err);
          });
      });
    }
  }, [audioStreamerRef]);

  // Effect 2: Manage audio player lifecycle based on connection state.
  useEffect(() => {
    if (connected) {
      audioStreamerRef.current?.resume();
    } else {
      audioStreamerRef.current?.stop();
    }
  }, [connected]);

  // Effect 3: Bind client event listeners.
  useEffect(() => {
    const onOpen = () => {
      setConnected(true);
    };

    const onClose = () => {
      setConnected(false);
      setIsGenerating(false);
    };

    const onTurnComplete = () => {
      setIsGenerating(true);
    };

    const onInterrupted = () => {
      // LOGIKA PŘERUŠENÍ:
      const currentInputVol = userVolumeRef.current;
      const SCREAM_THRESHOLD = 0.12; 

      if (audioStreamerRef.current) {
        if (currentInputVol > SCREAM_THRESHOLD) {
           audioStreamerRef.current.interrupt();
        } else {
           // Soft interrupt (let buffer finish)
        }
      }
      setIsGenerating(false);
    };

    const onAudio = (data: ArrayBuffer) => {
      setIsGenerating(false);
      if (audioStreamerRef.current) {
        audioStreamerRef.current.addPCM16(new Uint8Array(data));
      }
    };

    // Bind event listeners
    client.on('open', onOpen);
    client.on('close', onClose);
    client.on('interrupted', onInterrupted);
    client.on('audio', onAudio);
    client.on('turncomplete', onTurnComplete);

    return () => {
      // Clean up event listeners
      client.off('open', onOpen);
      client.off('close', onClose);
      client.off('interrupted', onInterrupted);
      client.off('audio', onAudio);
      client.off('turncomplete', onTurnComplete);
    };
  }, [client]);

  const connect = useCallback(async () => {
    if (!config) {
      throw new Error('config has not been set');
    }
    await client.connect(config);
  }, [client, config]);

  const disconnect = useCallback(() => {
    client.disconnect();
  }, [client]);

  const setVoiceEffect = useCallback((effect: VoiceEffect) => {
    if (audioStreamerRef.current) {
        audioStreamerRef.current.setEffect(effect);
    }
  }, []);

  const setAmbience = useCallback((ambience: AmbienceType) => {
    if (audioStreamerRef.current) {
      audioStreamerRef.current.setAmbience(ambience);
    }
  }, []);

  const downloadAudio = useCallback(async () => {
    if (!audioStreamerRef.current) return;
    
    // Async stop to ensure all data is flushed
    const blob = await audioStreamerRef.current.stopRecording();
    
    if (blob && blob.size > 0) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `urazka_${new Date().toISOString()}.webm`;
        a.click();
        window.URL.revokeObjectURL(url);
    } else {
        alert("Žádný záznam k uložení. Musíš chvíli mluvit.");
    }
    
    // Resume recording if still connected
    if (connected) {
        audioStreamerRef.current.startRecording();
    }
  }, [connected]);

  /**
   * Replays the last captured audio from the user with a playback rate effect.
   */
  const mockUserAudio = useCallback((speed: number = 1.5) => {
      if (!recorderRef.current || !audioStreamerRef.current) {
          console.warn("Cannot mock user: recorder or streamer not ready");
          return;
      }
      // Get last 3 seconds of audio
      const buffer = recorderRef.current.getLastAudio(3);
      
      // Add a slight delay before mocking to make sure we aren't overlapping too much
      // or just fire it immediately for chaos.
      audioStreamerRef.current.playBuffer(buffer, recorderRef.current.sampleRate, speed);
  }, []);

  return {
    client,
    config,
    setConfig,
    connect,
    connected,
    disconnect,
    isGenerating,
    volume,
    setVoiceEffect,
    setAmbience,
    analyser,
    downloadAudio,
    userVolumeRef,
    mockUserAudio,
    recorderRef
  };
}
