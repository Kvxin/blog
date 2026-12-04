import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Form, Input, Select, Space, Spin, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useNavigate, useParams } from 'react-router-dom';
import { postInputSchema, type AiSummaryResult, type PostInput, type PostRecord } from '@blog/contracts';
import { request, errorMessage } from '../../lib/api-client';
import { MarkdownEditor } from '../../components/MarkdownEditor';
import { useUnsavedChanges } from '../../lib/use-unsaved-changes';
import { ImageField } from '../media/ImageField';
import { TaxonomySelect } from '../taxonomy/TaxonomySelect';
import { TranslateButton } from '../ai/TranslateButton';

type FormValues = Omit<PostInput, 'publishedAt'> & { publishedAt: string | null };
const emptyTranslation = { locale: 'zh-cn', title: '', description: '', content: '', coverUrl: '' };

export function PostEditor() {
  const { id } = useParams();
  const justCreatedIdRef = useRef<string | null>(null);
  const instanceKeyRef = useRef(0);
  const prevIdRef = useRef(id);
  if (prevIdRef.current !== id) {
    if (!(prevIdRef.current === undefined && id && id === justCreatedIdRef.current)) {
      instanceKeyRef.current += 1;
      justCreatedIdRef.current = null;
    }
    prevIdRef.current = id;
  }

  const query = useQuery({ queryKey: ['post', id], queryFn: () => request<PostRecord>(`/posts/${id}`), enabled: !!id });
  if (id && query.isPending) return <Spin />;
  if (id && query.isError) return <Alert type="error" title={errorMessage(query.error)} action={<Button onClick={() => void query.refetch()}>重试</Button>} />;
  return <EditorForm key={instanceKeyRef.current} post={query.data} isNew={!id} onCreated={(newId) => { justCreatedIdRef.current = newId; }} />;
}

function EditorForm({ post, isNew, onCreated }: { post?: PostRecord; isNew: boolean; onCreated: (id: string) => void }) {
  const [form] = Form.useForm<FormValues>();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { message, modal } = App.useApp();
  const [currentPost, setCurrentPost] = useState(post);
  const [dirty, setDirty] = useState(false);
  const saveModeRef = useRef<'stay' | 'exit'>('stay');
  useUnsavedChanges(dirty);

  const mutation = useMutation({
    mutationFn: async (values: FormValues) => {
      const target = currentPost;
      const raw = {
        ...values,
        publishedAt: values.publishedAt ? new Date(values.publishedAt).toISOString() : null,
        translations: values.translations.map((translation) => ({ ...translation, coverUrl: translation.coverUrl || null })),
      };
      const result = postInputSchema.safeParse(raw);
      if (!result.success) throw new Error(result.error.issues.map((issue) => issue.message).join('; '));
      return request<PostRecord>(target ? `/posts/${target.id}` : '/posts', {
        method: target ? 'PUT' : 'POST',
        body: target ? { ...result.data, expectedUpdatedAt: target.updatedAt } : result.data,
      });
    },
    onSuccess: async (saved) => {
      const mode = saveModeRef.current;
      saveModeRef.current = 'stay';
      setCurrentPost(saved);
      setDirty(false);
      client.setQueryData(['post', saved.id], saved);
      await client.invalidateQueries({ queryKey: ['posts'] });
      if (mode === 'exit') {
        message.success('文章已保存到数据库');
        navigate('/posts');
      } else {
        message.success('已保存修改，可继续编辑');
        if (isNew && !currentPost) {
          onCreated(saved.id);
          navigate(`/posts/${saved.id}`, { replace: true });
        }
      }
    },
    onError: (error) => {
      saveModeRef.current = 'stay';
      message.error(errorMessage(error));
    },
  });

  const submitStayRef = useRef<() => void>(() => {});
  submitStayRef.current = () => {
    if (mutation.isPending) return;
    saveModeRef.current = 'stay';
    form.submit();
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        submitStayRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const back = () => {
    if (!dirty) return navigate('/posts');
    modal.confirm({ title: '放弃未保存的修改？', onOk: () => navigate('/posts'), okText: '放弃修改', cancelText: '继续编辑' });
  };

  const [summarizingIdx, setSummarizingIdx] = useState<number | null>(null);
  const handleSummarize = async (index: number) => {
    const row = form.getFieldValue(['translations', index]) as FormValues['translations'][number] | undefined;
    if (!row?.content?.trim()) {
      message.warning('请先填写正文后再生成摘要');
      return;
    }
    setSummarizingIdx(index);
    try {
      const result = await request<AiSummaryResult>('/ai/summarize', {
        method: 'POST',
        body: {
          locale: row.locale || 'zh-cn',
          title: row.title || undefined,
          content: row.content,
        },
      });
      form.setFieldValue(['translations', index, 'description'], result.summary);
      setDirty(true);
      message.success('已生成摘要，记得保存文章');
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setSummarizingIdx(null);
    }
  };

  return <>
    <Typography.Title level={2}>{currentPost ? '编辑文章' : '新建文章'}</Typography.Title>
    <Alert type="info" showIcon title="保存后请到发布管理一键上线" description="设置为已发布且发布时间已到的文章会在发布后写入 Workers KV 快照并即时更新线上博客。" style={{ marginBottom: 20 }} />
    <Card>
      <Form form={form} layout="vertical" initialValues={post ?? { translationKey: '', status: 'DRAFT', categoryId: null, tagIds: [], publishedAt: null, translations: [emptyTranslation] }}
        onValuesChange={() => setDirty(true)} onFinish={(values) => mutation.mutate(values)}>
        <Form.Item name="translationKey" label="文章标识 / URL slug" rules={[{ required: true }, { pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, message: '使用小写字母、数字和连字符' }]}>
          <Input maxLength={120} placeholder="my-first-post" />
        </Form.Item>
        <Form.Item name="categoryId" label="文章分类">
          <TaxonomySelect kind="categories" selected={currentPost?.category ? [currentPost.category] : []} />
        </Form.Item>
        <Form.Item name="tagIds" label="文章标签（最多 50 个）">
          <TaxonomySelect kind="tags" multiple selected={currentPost?.tags ?? []} />
        </Form.Item>
        <Form.Item name="status" label="状态" rules={[{ required: true }]}>
          <Select options={[{ value: 'DRAFT', label: '草稿' }, { value: 'PUBLISHED', label: '已发布（D1）' }, { value: 'ARCHIVED', label: '归档' }]}
            onChange={(nextStatus) => {
              if (nextStatus === 'PUBLISHED' && !form.getFieldValue('publishedAt')) {
                form.setFieldValue('publishedAt', new Date().toISOString());
              }
            }} />
        </Form.Item>
        <Form.Item name="publishedAt" label="发布时间（已发布必填）"
          getValueProps={(value: string | null) => ({ value: value ? dayjs(value) : null })}
          normalize={(value: Dayjs | null) => (value && value.isValid() ? value.toISOString() : null)}>
          <DatePicker showTime format="YYYY-MM-DD HH:mm:ss" allowClear placeholder="选择发布日期与时间" style={{ width: '100%', maxWidth: 280 }} />
        </Form.Item>
        <Button style={{ marginBottom: 20 }} onClick={() => { form.setFieldValue('publishedAt', new Date().toISOString()); setDirty(true); }}>设为当前时间</Button>
        <Form.List name="translations">
          {(fields, { add, remove }) => <Space orientation="vertical" className="full-width" size="large">
            {fields.map((field) => <Card key={field.key} title={`语言版本 ${field.name + 1}`} extra={fields.length > 1 ? <Button danger onClick={() => { remove(field.name); setDirty(true); }}>移除版本</Button> : null}>
              <Form.Item name={[field.name, 'locale']} label="语言代码" rules={[{ required: true }, { pattern: /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/, message: '例如 zh-cn、en' }]}><Input maxLength={35} /></Form.Item>
              <Form.Item name={[field.name, 'title']} label="标题" rules={[{ required: true }]}><Input maxLength={200} /></Form.Item>
              <Form.Item name={[field.name, 'description']} label="摘要"
                extra={<Button size="small" type="link" style={{ paddingInline: 0 }} loading={summarizingIdx === field.name} disabled={summarizingIdx !== null && summarizingIdx !== field.name} onClick={() => void handleSummarize(field.name)}>AI 生成摘要</Button>}>
                <Input.TextArea rows={2} maxLength={500} />
              </Form.Item>
              <Form.Item name={[field.name, 'coverUrl']} label="封面图片（可选）"><ImageField /></Form.Item>
              <Form.Item name={[field.name, 'content']} label="正文" rules={[{ required: true }]}><MarkdownEditor /></Form.Item>
            </Card>)}
            <Space wrap>
            <Button disabled={fields.length >= 20} onClick={() => { add({ ...emptyTranslation, locale: '' }); setDirty(true); }}>添加语言版本</Button>
            <TranslateButton getSource={() => {
              const sources = form.getFieldValue('translations');
              const source = sources.find((item: FormValues['translations'][number]) => item.locale === 'zh-cn') ?? sources.find((item: FormValues['translations'][number]) => item.locale !== 'en');
              if (!source?.content) throw new Error('请先填写非英文正文');
              return { kind: 'post', sourceLocale: source.locale, title: source.title, description: source.description ?? '', content: source.content };
            }} onApply={(result) => {
              const values = form.getFieldValue('translations') as FormValues['translations'];
              const source = values.find((item) => item.locale === 'zh-cn') ?? values.find((item) => item.locale !== 'en');
              const apply = () => { const english = { ...source!, locale: 'en', title: result.title!, description: result.description!, content: result.content };
                form.setFieldValue('translations', [...values.filter((item) => item.locale !== 'en'), english]); setDirty(true); };
              if (values.some((item) => item.locale === 'en')) modal.confirm({ title: '替换编辑器中已有英文版本？', content: '其他语言版本保留，仍需手动保存。', onOk: apply, okText: '替换英文', cancelText: '取消' });
              else if (values.length >= 20) message.error('语言版本已达上限'); else apply();
            }} />
            </Space>
          </Space>}
        </Form.List>
        <Space className="editor-actions" wrap style={{ marginTop: 24 }}>
          <Button type="primary" loading={mutation.isPending} onClick={() => { saveModeRef.current = 'stay'; form.submit(); }}>保存 (Ctrl+S)</Button>
          <Button loading={mutation.isPending} onClick={() => { saveModeRef.current = 'exit'; form.submit(); }}>保存并返回</Button>
          <Button onClick={back}>返回列表</Button>
        </Space>
      </Form>
    </Card>
  </>;
}
