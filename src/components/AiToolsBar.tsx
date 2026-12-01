import React, { useState } from 'react';
import { Sparkles, FileText, Languages, CheckCheck, ListChecks, Copy, Check, ArrowRight } from 'lucide-react';
import { postJsonWithRetry } from '../utils/apiClient';

interface AiToolsBarProps {
  transcript: string;
  onApplyPolishedText?: (text: string) => void;
}

export const AiToolsBar: React.FC<AiToolsBarProps> = ({ transcript, onApplyPolishedText }) => {
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [resultTitle, setResultTitle] = useState<string>('');
  const [resultContent, setResultContent] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleRunAiTool = async (action: string, title: string) => {
    if (!transcript.trim()) return;

    setActiveAction(action);
    setResultTitle(title);
    setIsLoading(true);
    setErrorMessage(null);
    setResultContent(null);

    try {
      const { ok, data } = await postJsonWithRetry<{
        success?: boolean;
        result?: string;
        error?: string;
      }>('/api/analyze', {
        text: transcript,
        action,
      });

      if (!ok || !data || typeof data.result !== 'string') {
        throw new Error(
          typeof data?.error === 'string' ? data.error : 'هەڵەیەک لە پرۆسەی شیکاری ڕوویدا'
        );
      }

      setResultContent(data.result);
    } catch (err: any) {
      setErrorMessage(err?.message || 'هەڵەیەک ڕوویدا');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!resultContent) return;
    try {
      await navigator.clipboard.writeText(resultContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Action buttons strip */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-400 flex items-center gap-1.5 ml-2">
          <Sparkles className="w-3.5 h-3.5 text-teal-400" />
          <span>ئامرازە ژیرەکان (gemini-3.8-flash):</span>
        </span>

        <button
          onClick={() => handleRunAiTool('summarize', 'کورتکراوەی پوختەی دەق')}
          disabled={!transcript.trim() || isLoading}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 disabled:opacity-40 text-slate-200 rounded-lg text-xs font-medium transition-all cursor-pointer"
        >
          <FileText className="w-3.5 h-3.5 text-teal-400" />
          <span>کورتکردنەوە</span>
        </button>

        <button
          onClick={() => handleRunAiTool('punctuate', 'ڕێکخستنی خاڵبەندی و ڕێنووسی کوردی')}
          disabled={!transcript.trim() || isLoading}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 disabled:opacity-40 text-slate-200 rounded-lg text-xs font-medium transition-all cursor-pointer"
        >
          <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>ڕێکخستنی ڕێنووس و خاڵبەندی</span>
        </button>

        <button
          onClick={() => handleRunAiTool('translate_en', 'وەرگێڕانی دەق بۆ ئینگلیزی')}
          disabled={!transcript.trim() || isLoading}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 disabled:opacity-40 text-slate-200 rounded-lg text-xs font-medium transition-all cursor-pointer"
        >
          <Languages className="w-3.5 h-3.5 text-sky-400" />
          <span>وەرگێڕان بۆ ئینگلیزی</span>
        </button>

        <button
          onClick={() => handleRunAiTool('extract_action_items', 'خاڵە سەرەکی و بڕیارەکان')}
          disabled={!transcript.trim() || isLoading}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 disabled:opacity-40 text-slate-200 rounded-lg text-xs font-medium transition-all cursor-pointer"
        >
          <ListChecks className="w-3.5 h-3.5 text-amber-400" />
          <span>خاڵە کردارییەکان</span>
        </button>
      </div>

      {/* Result Display Box */}
      {(isLoading || resultContent || errorMessage) && (
        <div className="p-4 bg-slate-900/80 rounded-xl border border-teal-500/30 flex flex-col gap-2 transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-teal-300 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-400 animate-spin" style={{ animationDuration: '3s' }} />
              <span>{resultTitle}</span>
            </span>

            {resultContent && (
              <div className="flex items-center gap-2">
                {activeAction === 'punctuate' && onApplyPolishedText && (
                  <button
                    onClick={() => onApplyPolishedText(resultContent)}
                    className="flex items-center gap-1 px-2.5 py-1 bg-emerald-600/80 hover:bg-emerald-600 text-white rounded text-[11px] font-medium transition-colors cursor-pointer"
                  >
                    <span>جێبەجێکردن لەسەر دەقەکە</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
                <button
                  onClick={handleCopy}
                  className="flex items-center gap-1 px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[11px] font-medium transition-colors cursor-pointer"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? 'کۆپیکرا' : 'کۆپیکردن'}</span>
                </button>
              </div>
            )}
          </div>

          {isLoading && (
            <div className="py-4 flex items-center justify-center text-xs text-slate-400 gap-2">
              <span className="w-2 h-2 rounded-full bg-teal-400 animate-ping" />
              <span>خەریکی شیکردنەوە و ئامادەکردنە بە gemini-3.8-flash...</span>
            </div>
          )}

          {errorMessage && (
            <div className="text-xs text-rose-400 py-1">{errorMessage}</div>
          )}

          {resultContent && (
            <div
              dir={activeAction === 'translate_en' ? 'ltr' : 'rtl'}
              className={`p-3 bg-slate-950/70 rounded-lg text-sm text-slate-200 whitespace-pre-wrap leading-relaxed ${
                activeAction === 'translate_en' ? 'font-sans' : 'font-kurdish'
              }`}
            >
              {resultContent}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
