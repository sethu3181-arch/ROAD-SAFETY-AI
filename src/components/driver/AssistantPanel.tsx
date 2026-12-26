import React, { useState } from 'react';
import { Send, Loader2, Shield, AlertTriangle } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { DataMode, UserRole } from '../../types.ts';

interface AssistantPanelProps {
  mode: DataMode;
  role: UserRole;
  context?: Record<string, unknown>;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  groundingNote?: string;
  dataClassification?: string[];
  error?: boolean;
}

const DRIVER_PROMPTS = [
  'What road hazards are ahead right now?',
  'What does a Guardian Network warning mean?',
  'How should I approach a school zone safely?',
  'What is the difference between historical and verified records?',
];

const ENGINEER_PROMPTS = [
  'Which segments are flagged by the Hidden Risk Screener?',
  'Explain Risk Score vs Evidence Confidence for this dataset.',
  'Summarize the current BOQ estimate limitations.',
  'Which segments still need field verification?',
];

export const AssistantPanel: React.FC<AssistantPanelProps> = ({ mode, role, context }) => {
  const isEngineer = role === 'ENGINEER' || role === 'SUPER_ADMIN';
  const suggestions = isEngineer ? ENGINEER_PROMPTS : DRIVER_PROMPTS;

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      text: isEngineer
        ? `Ready to assist with ${mode} engineering records, risk methodology, evidence confidence, IRC references, BOQ, and verification priorities. Responses distinguish verified facts from estimates and missing data.`
        : `Hi, I'm your RoadShield AI safety assistant (${mode} mode). Ask me about hazards ahead, alert meanings, precautions, Guardian Network warnings, or your current navigation.`,
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  const sendQuestion = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || loading) return;
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', text: trimmed }]);
    setLoading(true);
    try {
      const data = await apiFetch<{
        answer: string;
        groundingNote: string;
        dataClassification: string[];
      }>('/api/ai/assistant', {
        method: 'POST',
        body: JSON.stringify({ question: trimmed, mode, context }),
      });
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.answer,
          groundingNote: data.groundingNote,
          dataClassification: data.dataClassification,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err instanceof Error ? err.message : 'AI Assistant is temporarily unavailable.',
          error: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-190px)] min-h-[480px] rounded-xl bg-[#141619] border border-[#262A31] overflow-hidden">
      <div className="px-5 py-3.5 border-b border-[#262A31] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Shield className="w-4 h-4 text-[#FACC15]" />
          <h2 className="font-display text-base font-semibold text-white">
            RoadShield AI Assistant
          </h2>
        </div>
        <span className="text-xs text-[#A1A1AA]">
          {mode} mode · Grounded in authorized records
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {messages.map((m, idx) => (
          <div
            key={idx}
            className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-2xl rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                m.role === 'user'
                  ? 'bg-[#FACC15] text-[#0B0C0E] font-medium'
                  : m.error
                    ? 'bg-[#2A1515] border border-[#5C2424] text-[#FCA5A5]'
                    : 'bg-[#1C1F24] border border-[#2C3038] text-[#F4F4F5]'
              }`}
            >
              {m.error && (
                <div className="flex items-center gap-1.5 text-xs font-semibold mb-1">
                  <AlertTriangle className="w-3.5 h-3.5" /> Service Notice
                </div>
              )}
              <div>{m.text}</div>
              {m.groundingNote && (
                <div className="mt-2 pt-2 border-t border-[#2C3038] text-[11px] text-[#A1A1AA]">
                  {m.groundingNote}
                </div>
              )}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex items-center gap-2 text-xs text-[#A1A1AA]">
            <Loader2 className="w-4 h-4 animate-spin text-[#FACC15]" />
            Checking authorized RoadShield records...
          </div>
        )}
      </div>

      <div className="px-5 py-3 border-t border-[#262A31] bg-[#101215] space-y-3">
        <div className="flex flex-wrap gap-2">
          {suggestions.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => void sendQuestion(q)}
              className="px-3 py-1.5 rounded-lg bg-[#1C1F24] hover:bg-[#262A31] border border-[#2C3038] text-xs text-[#D4D4D8] transition-colors text-left"
            >
              {q}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendQuestion(input);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask a road safety or engineering question..."
            className="flex-1 h-11 px-4 rounded-lg bg-[#1C1F24] border border-[#2C3038] text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#FACC15]"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="h-11 px-5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-[#0B0C0E] font-semibold text-sm flex items-center gap-2 disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            Ask
          </button>
        </form>
      </div>
    </div>
  );
};
