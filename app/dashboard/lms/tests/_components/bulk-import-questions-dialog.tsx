"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  ChevronDown,
  ChevronUp,
  FileText,
  FileUp,
  HelpCircle,
  Sparkles,
  Upload,
} from "lucide-react";
import type { QuestionDraft } from "@/app/dashboard/lms/tests/new/_components/create-test-view";

export type BulkImportMode = "append" | "replace";

interface BulkImportQuestionsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingCount: number;
  parseQuestions: (rawText: string) => QuestionDraft[];
  onImport: (questions: QuestionDraft[], mode: BulkImportMode) => void;
}

export function BulkImportQuestionsDialog({
  open,
  onOpenChange,
  existingCount,
  parseQuestions,
  onImport,
}: BulkImportQuestionsDialogProps) {
  const [text, setText] = useState("");
  const [importMode, setImportMode] = useState<BulkImportMode>("append");
  const [showGuide, setShowGuide] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => {
    if (!text.trim()) return [];
    return parseQuestions(text);
  }, [text, parseQuestions]);

  const summary = useMemo(() => {
    let totalPoints = 0;
    let choiceCount = 0;
    let textCount = 0;
    let matchingCount = 0;
    let withCodeCount = 0;

    for (const q of parsed) {
      totalPoints += q.points || 1;
      if (q.codeSnippet?.trim()) withCodeCount++;
      if (q.type === "MATCHING") matchingCount++;
      else if (q.type === "TEXT" || q.type === "NUMERICAL" || q.type === "BLANKS") textCount++;
      else choiceCount++;
    }

    return { totalPoints, choiceCount, textCount, matchingCount, withCodeCount };
  }, [parsed]);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      setText(content);
    } finally {
      e.target.value = "";
    }
  };

  const handleSubmit = () => {
    if (parsed.length === 0) return;
    onImport(parsed, existingCount > 0 ? importMode : "append");
    setText("");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-4 gap-3 text-xs sm:max-w-[660px] max-h-[90vh] flex flex-col">
        <DialogHeader className="pb-2 border-b gap-1 place-items-start text-left shrink-0">
          <div className="flex items-center justify-between w-full gap-2 pr-6">
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <span>Быстрый импорт вопросов</span>
            </DialogTitle>

            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".md,.txt,.markdown"
                onChange={handleFilePick}
                className="hidden"
              />
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                className="h-7 px-2.5 text-xs gap-1.5 font-medium"
              >
                <Upload className="h-3.5 w-3.5 text-primary" />
                <span>Загрузить .md / .txt</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setShowGuide((v) => !v)}
                className="h-7 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
              >
                <HelpCircle className="h-3.5 w-3.5 text-primary" />
                <span>Формат</span>
                {showGuide ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </Button>
            </div>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            Вставьте текст или загрузите файл. Парсер сам определит баллы, код, варианты ответа и сопоставления.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2.5 overflow-y-auto flex-1 min-h-0 pr-0.5">
          {showGuide && (
            <div className="p-2.5 rounded-lg border bg-muted/40 text-[11px] space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-muted-foreground">
                <div className="space-y-0.5">
                  <p className="font-sans font-semibold text-foreground">Выбор и баллы:</p>
                  <p>1. Вопрос? [3]</p>
                  <p>a) Неверно</p>
                  <p>*b) Верно (несколько * = мультивыбор)</p>
                </div>
                <div className="space-y-0.5">
                  <p className="font-sans font-semibold text-foreground">Текст, код и пары:</p>
                  <p>2. Вопрос [4] + ```js ... ``` + *ответ</p>
                  <p>3. Сопоставьте [3]</p>
                  <p>map() → Преобразование</p>
                </div>
              </div>
            </div>
          )}

          <Textarea
            placeholder={
              "1. Какой метод HTTP используется для создания ресурса? [1]\na) GET\n*b) POST\nc) PUT\n\n2. Объясните разницу между let и const. [4]\n*let позволяет переназначать, const запрещает."
            }
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-h-[200px] max-h-[320px] text-xs font-mono bg-background leading-relaxed"
          />

          {/* Live Preview Summary */}
          {text.trim() && (
            <div className="p-2.5 rounded-lg border bg-muted/30 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              {parsed.length > 0 ? (
                <>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <FileText className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span className="font-semibold text-foreground">
                      Распознано: {parsed.length} вопр.
                    </span>
                    <Badge
                      variant="outline"
                      className="text-[10px] px-1.5 py-0 border-primary/30 text-primary bg-primary/10 font-medium"
                    >
                      {summary.totalPoints} баллов
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap text-muted-foreground">
                    {summary.choiceCount > 0 && <span>Выбор: {summary.choiceCount}</span>}
                    {summary.textCount > 0 && <span>· Текст: {summary.textCount}</span>}
                    {summary.matchingCount > 0 && <span>· Пары: {summary.matchingCount}</span>}
                    {summary.withCodeCount > 0 && (
                      <span className="text-primary font-medium">
                        · С кодом: {summary.withCodeCount}
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <span className="text-destructive font-medium">
                  Не удалось распознать вопросы — проверьте нумерацию или отступы.
                </span>
              )}
            </div>
          )}

          {/* Mode switcher when test already has questions */}
          {existingCount > 0 && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-muted/60 rounded-lg border text-xs">
              <button
                type="button"
                onClick={() => setImportMode("append")}
                className={`h-7 px-2.5 rounded-md font-medium transition-colors ${
                  importMode === "append"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Добавить к текущим ({existingCount})
              </button>
              <button
                type="button"
                onClick={() => setImportMode("replace")}
                className={`h-7 px-2.5 rounded-md font-medium transition-colors ${
                  importMode === "replace"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Заменить все ({existingCount})
              </button>
            </div>
          )}
        </div>

        <DialogFooter className="flex flex-row justify-end gap-2 pt-2 border-t shrink-0">
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="h-7 px-3 text-xs"
          >
            Отмена
          </Button>
          <Button
            type="button"
            size="xs"
            onClick={handleSubmit}
            disabled={parsed.length === 0}
            className="h-7 px-3 text-xs font-medium gap-1.5"
          >
            <FileUp className="h-3.5 w-3.5" />
            <span>
              {parsed.length > 0 ? `Импортировать (${parsed.length})` : "Импортировать"}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
