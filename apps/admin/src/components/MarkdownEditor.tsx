import { useRef, useState, type ClipboardEvent, type DragEvent, type SyntheticEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Input, Segmented, Space, Tag, Typography } from 'antd';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import type { MediaConfig } from '@blog/contracts';
import ReactMarkdown from 'react-markdown';
import { ImagePicker } from '../features/media/ImagePicker';
import { errorMessage, request, uploadImage } from '../lib/api-client';
import { useMobile } from '../lib/use-mobile';

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
type EditorMode = 'edit' | 'split' | 'preview';

function isSupportedImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.ico$/i.test(file.name);
}

export function MarkdownEditor({ value = '', onChange }: { value?: string; onChange?: (value: string) => void }) {
  const mobile = useMobile();
  const client = useQueryClient();
  const { message } = App.useApp();
  const [mode, setMode] = useState<EditorMode>('edit');
  const [uploading, setUploading] = useState(0);
  const textareaRef = useRef<TextAreaRef>(null);
  const latestValueRef = useRef(value);
  latestValueRef.current = value;
  const selectionRef = useRef<{ start: number; end: number } | null>(null);

  const mediaConfig = useQuery({
    queryKey: ['media-config'],
    queryFn: () => request<MediaConfig>('/media/config'),
    staleTime: 300_000,
  });
  const mediaBase = (mediaConfig.data?.publicBaseUrl || '/cdn').replace(/\/+$/, '');
  const mediaPrefix = mediaConfig.data?.prefix || 'blog/';
  const isTrustedImage = (src?: string) =>
    Boolean(src && (src.startsWith(`/cdn/${mediaPrefix}`) || src.startsWith(`${mediaBase}/${mediaPrefix}`)));

  const activeMode: EditorMode = mobile && mode === 'split' ? 'edit' : mode;

  const rememberSelection = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    selectionRef.current = {
      start: event.currentTarget.selectionStart ?? latestValueRef.current.length,
      end: event.currentTarget.selectionEnd ?? latestValueRef.current.length,
    };
  };

  const insertAtCursor = (snippet: string) => {
    const current = latestValueRef.current;
    const selection = selectionRef.current;
    const start = selection ? Math.max(0, Math.min(current.length, selection.start)) : current.length;
    const end = selection ? Math.max(start, Math.min(current.length, selection.end)) : current.length;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const prefix = before.length === 0 ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const suffix = after.length === 0 ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    const next = `${before}${prefix}${snippet}${suffix}${after}`;
    const caret = before.length + prefix.length + snippet.length;
    latestValueRef.current = next;
    selectionRef.current = { start: caret, end: caret };
    onChange?.(next);
    requestAnimationFrame(() => {
      const element = textareaRef.current?.resizableTextArea?.textArea;
      if (element && document.activeElement === element) {
        element.setSelectionRange(caret, caret);
      }
    });
  };

  const uploadFiles = async (files: File[]) => {
    const valid = files.filter((file) => {
      if (file.size > MAX_IMAGE_SIZE) {
        message.error(`${file.name || '图片'} 超过 10 MB 限制`);
        return false;
      }
      return true;
    });
    if (!valid.length) return;
    setUploading((count) => count + valid.length);
    try {
      for (const file of valid) {
        try {
          const uploaded = await uploadImage(file);
          await client.invalidateQueries({ queryKey: ['media'] });
          const alt = (uploaded.alt || uploaded.originalName).replace(/[\[\]\\\r\n]/g, ' ');
          insertAtCursor(`![${alt}](${uploaded.url})`);
          message.success(`已上传并插入：${uploaded.originalName}`);
        } catch (error) {
          message.error(errorMessage(error));
        } finally {
          setUploading((count) => Math.max(0, count - 1));
        }
      }
    } catch (error) {
      message.error(errorMessage(error));
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    rememberSelection(event);
    const directFiles = Array.from(event.clipboardData?.files ?? []);
    const itemFiles = directFiles.length
      ? directFiles
      : Array.from(event.clipboardData?.items ?? [])
          .filter((item) => item.kind === 'file')
          .map((item) => item.getAsFile())
          .filter((file): file is File => file !== null);
    const images = itemFiles.filter(isSupportedImageFile);
    if (!images.length) return;
    event.preventDefault();
    void uploadFiles(images);
  };

  const handleDrop = (event: DragEvent<HTMLTextAreaElement>) => {
    const images = Array.from(event.dataTransfer?.files ?? []).filter(isSupportedImageFile);
    if (!images.length) return;
    event.preventDefault();
    rememberSelection(event);
    void uploadFiles(images);
  };

  const modeOptions = mobile
    ? [{ value: 'edit', label: '编辑' }, { value: 'preview', label: '预览' }]
    : [{ value: 'edit', label: '编辑' }, { value: 'split', label: '分屏' }, { value: 'preview', label: '预览' }];

  const editorPane = (
    <Input.TextArea
      ref={textareaRef}
      value={value}
      onChange={(event) => {
        latestValueRef.current = event.target.value;
        selectionRef.current = {
          start: event.target.selectionStart ?? event.target.value.length,
          end: event.target.selectionEnd ?? event.target.value.length,
        };
        onChange?.(event.target.value);
      }}
      onSelect={rememberSelection}
      onClick={rememberSelection}
      onKeyUp={rememberSelection}
      onBlur={rememberSelection}
      onPaste={handlePaste}
      onDragOver={(event) => {
        if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) event.preventDefault();
      }}
      onDrop={handleDrop}
      rows={activeMode === 'split' ? 20 : 16}
      maxLength={200_000}
      placeholder="使用 Markdown 编写正文，不执行 MDX 或 HTML 代码；支持粘贴或拖拽图片直接上传"
    />
  );

  const previewPane = (
    <div className="markdown-preview">
      <Typography.Paragraph type="secondary">预览不执行原始 HTML/MDX，仅加载本项目 R2 图床图片。</Typography.Paragraph>
      <ReactMarkdown skipHtml components={{
        a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
        img: ({ alt, src }) => isTrustedImage(src) ? <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" /> : <span>[图片：{alt || '未填写说明'}]</span>,
      }}>{value}</ReactMarkdown>
    </div>
  );

  return (
    <Space orientation="vertical" className="full-width">
      <div className="markdown-toolbar">
        <Space wrap align="center">
          <ImagePicker onSelect={(image) => {
            const alt = (image.alt || image.originalName).replace(/[\[\]\\\r\n]/g, ' ');
            insertAtCursor(`![${alt}](${image.url})`);
          }} />
          <Typography.Text type="secondary">支持粘贴或拖拽图片直接上传</Typography.Text>
          {uploading > 0 && <Tag color="processing">正在上传图片 ({uploading})…</Tag>}
        </Space>
        <Segmented value={activeMode} onChange={(next) => setMode(next as EditorMode)} options={modeOptions} />
      </div>
      {activeMode === 'split' ? (
        <div className="markdown-editor-split">
          {editorPane}
          {previewPane}
        </div>
      ) : activeMode === 'preview' ? previewPane : editorPane}
    </Space>
  );
}
