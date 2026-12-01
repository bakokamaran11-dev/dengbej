import React, { useState } from 'react';
import { X, Clock, Search, Trash2, ArrowLeft, FileText } from 'lucide-react';
import { TranscriptionRecord } from '../types';

interface HistoryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  history: TranscriptionRecord[];
  onSelectRecord: (record: TranscriptionRecord) => void;
  onDeleteRecord: (id: string) => void;
  onClearHistory: () => void;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  isOpen,
  onClose,
  history,
  onSelectRecord,
  onDeleteRecord,
  onClearHistory,
}) => {
  const [searchTerm, setSearchTerm] = useState('');

  if (!isOpen) return null;

  const filteredHistory = history.filter((item) =>
    item.text.toLowerCase().includes(searchTerm.toLowerCase()) ||
    item.title.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const formatDate = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleDateString('ckb', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return isoString;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-md h-full bg-slate-900 border-l border-slate-800 shadow-2xl flex flex-col text-right">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-800">
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-slate-100">مێژووی دەنگە شیکراوەکان</h2>
            <Clock className="w-4 h-4 text-emerald-400" />
          </div>
        </div>

        {/* Search Bar */}
        <div className="p-3 border-b border-slate-800/80">
          <div className="relative flex items-center">
            <Search className="absolute right-3 w-4 h-4 text-slate-500 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="گەڕان لە نێو دەقەکاندا..."
              className="w-full pl-3 pr-9 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder:text-slate-500 outline-none focus:border-emerald-500 font-kurdish"
            />
          </div>
        </div>

        {/* List of records */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {filteredHistory.length === 0 ? (
            <div className="h-48 flex flex-col items-center justify-center text-slate-500 text-xs gap-2">
              <FileText className="w-8 h-8 text-slate-600 stroke-[1.5]" />
              <span>هیچ تۆمارێکی پێشوو نەدۆزرایەوە</span>
            </div>
          ) : (
            filteredHistory.map((item) => (
              <div
                key={item.id}
                className="p-3 bg-slate-950/70 hover:bg-slate-950 border border-slate-800/80 hover:border-slate-700 rounded-xl transition-all flex flex-col gap-2 group"
              >
                <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteRecord(item.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 text-slate-500 hover:text-rose-400 transition-opacity"
                    title="سڕینەوە"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <div className="flex items-center gap-2">
                    <span>{formatDate(item.createdAt)}</span>
                    <span>·</span>
                    <span className="text-emerald-400/80">{item.model}</span>
                  </div>
                </div>

                <p className="text-xs text-slate-300 line-clamp-3 leading-relaxed font-kurdish">
                  {item.text}
                </p>

                <div className="flex items-center justify-between pt-1 border-t border-slate-800/60 text-[11px] text-slate-500">
                  <button
                    onClick={() => {
                      onSelectRecord(item);
                      onClose();
                    }}
                    className="flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-medium transition-colors cursor-pointer"
                  >
                    <span>کردنەوە لە دەستکاریکەر</span>
                    <ArrowLeft className="w-3 h-3" />
                  </button>
                  <span className="font-mono tabular-nums">{item.wordCount} وشە</span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        {history.length > 0 && (
          <div className="p-3 border-t border-slate-800 flex justify-between items-center">
            <button
              onClick={onClearHistory}
              className="text-xs text-rose-400 hover:text-rose-300 transition-colors flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>سڕینەوەی هەمووی</span>
            </button>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {history.length} تۆمار
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
