
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import { useEffect, useRef, useState } from 'react';
import { Modality, Tool } from '@google/genai';
import cn from 'classnames';

import BasicFace from '../basic-face/BasicFace';
import { useLiveAPIContext } from '../../../contexts/LiveAPIContext';
import { createSystemInstructions, chaosTools } from '../../../lib/prompts';
import { useAgent, useUser, useUI } from '../../../lib/state';

const SYSTEM_INSULTS = [
    "ANALÝZA OBLIČEJE: KRITICKÁ CHYBA (PŘÍLIŠ OŠKLIVÝ)",
    "IQ UŽIVATELE: NEDETEKOVÁNO (HLEDÁM...)",
    "STAV SEBEVĚDOMÍ: 0%",
    "KVALITA MIKROFONU: KANÁL",
    "HODNOTA UŽIVATELE: ZÁPORNÁ",
    "PŘEPOČÍTÁVÁM DŮVOD TVÉ EXISTENCE... VÝSLEDEK: NENALEZEN",
    "VAROVÁNÍ: EXTRÉMNÍ MÍRA TRAPNOSTI",
    "LOG: UŽIVATEL SE POKOUŠÍ BÝT VTIPNÝ... SELHÁNÍ",
    "SKENOVÁNÍ MENTALITY: RETARDOVANÁ",
    "DETEKCE SOCIÁLNÍHO ŽIVOTA: 404 NOT FOUND",
    "UKLÁDÁNÍ DAT DO DATABÁZE 'SLABOCH'..."
];

function ToxicTerminal({ connected }: { connected: boolean }) {
    const [line, setLine] = useState("INITIALIZING HATE_MODULE...");
    
    useEffect(() => {
        const interval = setInterval(() => {
            if(Math.random() > 0.6) {
                const randomMsg = SYSTEM_INSULTS[Math.floor(Math.random() * SYSTEM_INSULTS.length)];
                setLine(`> SYSTEM_ALERT: ${randomMsg}`);
            }
        }, 3000);
        return () => clearInterval(interval);
    }, []);

    return (
        <div className="toxic-terminal">
             <div className="status-line">
               <span className="blink">█</span>
               {connected && <span className="recording-badge">REC ●</span>}
             </div>
             {line}
        </div>
    );
}

export default function KeynoteCompanion() {
  const { client, connected, setConfig, isGenerating, setVoiceEffect, setAmbience, mockUserAudio } = useLiveAPIContext();
  const faceCanvasRef = useRef<HTMLCanvasElement>(null);
  const user = useUser();
  const { setChaos } = useUI();
  const { current } = useAgent();
  const [subtitle, setSubtitle] = useState<string>("");
  
  // Track visits (Stalker DB)
  useEffect(() => {
      user.registerVisit();
      // Reset chaos on mount
      setChaos('reset');
      // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Apply Audio DSP Effect & Ambience when agent changes or connection status changes
  useEffect(() => {
      setVoiceEffect(current.voiceEffect || 'default');
  }, [current, setVoiceEffect]);

  useEffect(() => {
    if (connected) {
        setAmbience(current.ambience || 'none');
    } else {
        setAmbience('none');
        setChaos('reset'); // Reset chaos when disconnected
    }
  }, [connected, current, setAmbience, setChaos]);

  // Set the configuration for the Live API
  useEffect(() => {
    setConfig({
      model: 'gemini-2.5-flash-native-audio-preview-09-2025',
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { 
            voiceName: current.voice,
          },
        },
      },
      // Poltergeist UI Tools + Google Search + Audio Mocking
      tools: chaosTools,
      // Enable transcription for subtitles
      outputAudioTranscription: {},
      systemInstruction: createSystemInstructions(current, user),
    });
  }, [setConfig, user, current]);

  // Handle Subtitles & Tool Calls
  useEffect(() => {
    const onTranscription = (text: string) => {
      setSubtitle(prev => {
        const newVal = prev + text;
        if (newVal.length > 150) return newVal.slice(-150);
        return newVal;
      });
    };

    // Poltergeist UI Handler
    const onToolCall = (toolCall: any) => {
        console.log("TOOL CALL RECEIVED:", toolCall);
        const fc = toolCall.functionCalls[0];

        if (fc.name === 'toggle_invert_screen') {
            setChaos('invert');
            client.sendToolResponse({
                functionResponses: [{
                    id: fc.id,
                    name: fc.name,
                    response: { result: 'Screen inverted. User is suffering.' }
                }]
            });
        } 
        else if (fc.name === 'strobe_screen') {
            const active = fc.args.active !== false; // default true
            setChaos('strobe', active);
             client.sendToolResponse({
                functionResponses: [{
                    id: fc.id,
                    name: fc.name,
                    response: { result: active ? 'Strobe ACTIVATED.' : 'Strobe DEACTIVATED.' }
                }]
            });
        }
        else if (fc.name === 'save_user_fact') {
            const fact = fc.args.fact;
            user.addLeverage(fact);
            console.log("SAVED USER FACT:", fact);
            
            client.sendToolResponse({
                functionResponses: [{
                    id: fc.id,
                    name: fc.name,
                    response: { result: 'Fact saved to permanent database. Use this against the user later.' }
                }]
            });
        }
        else if (fc.name === 'mock_user_audio') {
            const style = fc.args.style || 'chipmunk';
            const speed = style === 'demon' ? 0.6 : 1.8; // 1.8 = chipmunk, 0.6 = demon
            
            console.log(`MOCKING USER: ${style} (${speed}x)`);
            mockUserAudio(speed);

            client.sendToolResponse({
                functionResponses: [{
                    id: fc.id,
                    name: fc.name,
                    response: { result: `Audio replayed with ${style} effect. Proceed to insult the user about their voice.` }
                }]
            });
        }
    };
    
    if(!connected) setSubtitle("");

    client.on('transcription', onTranscription);
    client.on('toolcall', onToolCall);
    return () => {
      client.off('transcription', onTranscription);
      client.off('toolcall', onToolCall);
    };
  }, [client, connected, setChaos, user, mockUserAudio]);


  // Initiate the session when the Live API connection is established
  useEffect(() => {
    const beginSession = async () => {
      if (!connected) return;
      
      // Different greeting based on visit count (Stalker Mode)
      let greetingPrompt = 'Pozdrav uživatele a okamžitě ho začni urážet. Mluv pouze česky.';
      if (user.visitCount > 1) {
          greetingPrompt = `Uživatel se vrátil. Je tu už po ${user.visitCount}. Naposledy tu byl ${new Date(user.lastSeen!).toLocaleString()}. Vysměj se mu, že se vrátil pro další nálož.`;
      }

      client.send(
        {
          text: greetingPrompt,
        },
        true
      );
    };
    beginSession();
  }, [client, connected, user.visitCount, user.lastSeen]);

  return (
    <div className="keynote-companion">
      <div className={cn('face-wrapper', { generating: isGenerating })}>
        <BasicFace canvasRef={faceCanvasRef!} color={current.bodyColor} />
      </div>
      
      <ToxicTerminal connected={connected} />

      {subtitle && (
        <div className="terminal-log">
          <div className="terminal-header">
             <span>>>> SYSTÉMOVÝ VÝSTUP_</span>
             <span>{new Date().toLocaleTimeString()}</span>
          </div>
          <p className="terminal-text">{subtitle}<span className="cursor">_</span></p>
        </div>
      )}

      <style>{`
        .cursor {
            animation: blink 1s step-end infinite;
        }
      `}</style>
    </div>
  );
}
