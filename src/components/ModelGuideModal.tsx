import React from 'react';
import { X } from 'lucide-react';

export const TRANSCRIPTION_LEVELS = [
  {
    id: 'LOW',
    label: 'خێرا',
    description:
      'ئەگەر دەنگەکەت ڕوونە و خێراییت لا گرنگە: ڕێکخستنی LOW باشترە، چونکە کاتی چاوەڕوانی کەم دەکاتەوە و هەمان کوالێتیی نووسینەوە دەدات.',
  },
  {
    id: 'MEDIUM',
    label: 'بنەڕەت',
    description:
      'ئەگەر دەنگەکە ژاوەژاوی تێدایە، قسەکردنەکە خێرایە، یان بابەتێکی ئاڵۆزە: ڕێکخستنی MEDIUM باشترە چونکە مۆدێلەکە لە ڕێگەی واتای گشتیی ڕستەکەوە وشە ناڕوونەکان ڕاست دەکاتەوە.',
  },
] as const;

export type TranscriptionThinkingLevel = (typeof TRANSCRIPTION_LEVELS)[number]['id'];

interface ModelGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  thinkingLevel: TranscriptionThinkingLevel;
  onSelectLevel: (level: TranscriptionThinkingLevel) => void;
}

export const ModelGuideModal: React.FC<ModelGuideModalProps> = ({
  isOpen,
  onClose,
  thinkingLevel,
  onSelectLevel,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 text-right overflow-y-auto max-h-[90vh]">
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-slate-100">
              بەراوردی ڕێکخستنەکانی Gemini 3.8 Flash
            </h2>
          </div>
        </div>

        <div className="mt-5 space-y-4">
          {TRANSCRIPTION_LEVELS.map(({ id, label, description }) => (
            <button
              key={id}
              type="button"
              onClick={() => onSelectLevel(id)}
              aria-pressed={thinkingLevel === id}
              className={`w-full p-4 rounded-xl border text-right transition-all cursor-pointer ${
                thinkingLevel === id
                  ? 'border-emerald-500 bg-emerald-500/10'
                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
              }`}
            >
              <span className="flex items-center justify-between gap-3">
                <span className="text-xs text-slate-300">{label}</span>
                <span className="font-mono text-xs font-semibold text-emerald-400">{id}</span>
              </span>
              <span className="block mt-2 text-xs text-slate-300 leading-relaxed">{description}</span>
            </button>
          ))}
          <p className="text-xs text-slate-400 leading-relaxed">
            بۆ بەراورد، هەمان دەنگ بە هەردوو ئاست شیکەرەوە و کاتی چاوەڕوانی و دەقەکان ببینە.
          </p>
        </div>

        <div className="mt-6 pt-4 border-t border-slate-800 flex justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-xs font-medium transition-colors cursor-pointer"
          >
            داخستن
          </button>
        </div>
      </div>
    </div>
  );
};
