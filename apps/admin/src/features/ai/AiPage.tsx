import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  AutoComplete,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Segmented,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
} from 'antd';
import {
  DEFAULT_TRANSLATION_PROMPT,
  DEFAULT_WORKERS_AI_MODEL,
  type AiConfig,
  type AiConfigInput,
  type AiProvider,
} from '@blog/contracts';
import { request, errorMessage } from '../../lib/api-client';

const WORKERS_AI_PRESET_MODELS = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/qwen/qwen2.5-72b-instruct',
  '@cf/mistralai/mistral-small-3.1-24b-instruct',
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b',
];

export function AiPage() {
  const config = useQuery({ queryKey: ['ai-config'], queryFn: () => request<AiConfig>('/ai/config') });
  if (config.isPending) return <Spin />;
  if (config.isError) return <Alert type="error" title={errorMessage(config.error)} action={<Button onClick={() => void config.refetch()}>重试</Button>} />;
  return <AiForm key={config.data.updatedAt ?? 'empty'} config={config.data} />;
}

function AiForm({ config }: { config: AiConfig }) {
  const [form] = Form.useForm<AiConfigInput>();
  const provider = Form.useWatch('provider', form) ?? config.provider;
  const client = useQueryClient();
  const { message, modal } = App.useApp();
  const [models, setModels] = useState<string[]>(WORKERS_AI_PRESET_MODELS);
  const [dirty, setDirty] = useState(false);

  const save = useMutation({
    mutationFn: (values: AiConfigInput) =>
      request<AiConfig>('/ai/config', {
        method: 'PUT',
        body: {
          provider: values.provider ?? 'workers-ai',
          workersAiModel: values.workersAiModel ?? DEFAULT_WORKERS_AI_MODEL,
          name: values.name ?? '',
          baseUrl: values.baseUrl ?? '',
          model: values.model ?? '',
          prompt: values.prompt ?? '',
          apiKey: values.apiKey,
          clearApiKey: values.clearApiKey,
          temperature: values.temperature ?? null,
          maxTokens: values.maxTokens ?? null,
          expectedUpdatedAt: config.updatedAt,
        } satisfies AiConfigInput,
      }),
    onSuccess: (data) => {
      client.setQueryData(['ai-config'], data);
      setDirty(false);
      message.success('AI 配置已保存');
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const fetchModels = useMutation({
    mutationFn: () => request<{ models: string[] }>('/ai/models', { method: 'POST', body: {} }),
    onSuccess: (data) => {
      setModels(data.models);
      message.success(`获取到 ${data.models.length} 个模型`);
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  const test = useMutation({
    mutationFn: () => request<{ latencyMs: number }>('/ai/test', { method: 'POST', body: {} }),
    onSuccess: (data) => message.success(`连接成功，耗时 ${data.latencyMs} ms`),
    onError: (error) => message.error(errorMessage(error)),
  });

  return (
    <Space orientation="vertical" size="large" className="full-width">
      <Typography.Title level={2}>AI 管理</Typography.Title>
      <Alert
        type="info"
        showIcon
        title="支持 Cloudflare Workers AI（免费免 API Key）与自定义 OpenAI 兼容接口"
        description="默认使用 Cloudflare Workers AI 原生绑定执行翻译和摘要生成；如需第三方模型，可切换至自定义 OpenAI 兼容接口并填写 HTTPS 地址与加密存储的 API Key。"
      />
      <Form
        form={form}
        layout="vertical"
        initialValues={{ ...config, apiKey: '', clearApiKey: false }}
        onValuesChange={() => setDirty(true)}
        onFinish={(values) => save.mutate(values)}
      >
        <Card
          title="模型服务提供商"
          extra={
            <Tag color={config.workersAiAvailable ? 'success' : 'default'}>
              {config.workersAiAvailable ? 'Workers AI 已绑定' : 'Workers AI 未绑定'}
            </Tag>
          }
        >
          <Form.Item name="provider" label="推理引擎">
            <Segmented<AiProvider>
              options={[
                { label: 'Cloudflare Workers AI（免费免 Key）', value: 'workers-ai' },
                { label: '自定义 OpenAI 兼容接口', value: 'openai' },
              ]}
            />
          </Form.Item>

          {provider === 'workers-ai' ? (
            <>
              <Form.Item
                name="workersAiModel"
                label="Workers AI 模型"
                extra="Cloudflare 免费额度内每日含 10,000 Neurons，推荐使用 Llama 3.3 70B 或 Qwen 2.5 72B。"
              >
                <AutoComplete
                  options={WORKERS_AI_PRESET_MODELS.map((value) => ({ value }))}
                  filterOption={(input, option) => String(option?.value).toLowerCase().includes(input.toLowerCase())}
                  placeholder={DEFAULT_WORKERS_AI_MODEL}
                />
              </Form.Item>
              <Space wrap>
                <Button
                  loading={test.isPending}
                  disabled={dirty || !config.workersAiAvailable}
                  onClick={() => void test.mutate()}
                >
                  测试 Workers AI 连接
                </Button>
              </Space>
            </>
          ) : (
            <>
              <Form.Item name="name" label="配置名称">
                <Input maxLength={80} placeholder="自定义接口名称" />
              </Form.Item>
              <Form.Item name="baseUrl" label="API Base URL" extra="填写接口前缀（通常以 /v1 结尾），仅支持公网 HTTPS。">
                <Input maxLength={2048} placeholder="https://api.openai.com/v1" autoComplete="off" />
              </Form.Item>
              <Form.Item
                name="apiKey"
                label="API Key"
                extra={config.hasApiKey ? '密钥已通过 AES-GCM 加密保存在 D1；留空保留原密钥。' : '尚未配置密钥。'}
              >
                <Input.Password
                  autoComplete="new-password"
                  maxLength={4096}
                  placeholder={config.hasApiKey ? '留空保留已保存密钥' : '填写你的 API Key'}
                />
              </Form.Item>
              <Form.Item name="clearApiKey" label="清除已保存密钥" valuePropName="checked">
                <Switch />
              </Form.Item>
              <Form.Item name="model" label="模型 ID">
                <AutoComplete
                  options={models.map((value) => ({ value }))}
                  filterOption={(input, option) => String(option?.value).toLowerCase().includes(input.toLowerCase())}
                  placeholder="手动填写模型，或获取模型列表"
                />
              </Form.Item>
              <Space wrap>
                <Button
                  loading={fetchModels.isPending}
                  disabled={dirty || !config.hasApiKey || !config.baseUrl}
                  onClick={() => fetchModels.mutate()}
                >
                  获取模型列表
                </Button>
                <Button
                  loading={test.isPending}
                  disabled={dirty || !config.hasApiKey || !config.baseUrl || !config.model}
                  onClick={() =>
                    modal.confirm({
                      title: '测试已保存的接口？',
                      content: '将发送一个简短请求，可能产生 API 费用。',
                      onOk: () => test.mutateAsync(),
                      okText: '测试连接',
                      cancelText: '取消',
                    })
                  }
                >
                  测试连接
                </Button>
              </Space>
            </>
          )}

          {dirty && <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>有未保存修改，请先保存再测试。</Typography.Paragraph>}
        </Card>

        <Card
          title="翻译提示词与生成参数"
          style={{ marginTop: 20 }}
          extra={
            <Button
              size="small"
              onClick={() => {
                form.setFieldValue('prompt', DEFAULT_TRANSLATION_PROMPT);
                setDirty(true);
              }}
            >
              重置默认提示词
            </Button>
          }
        >
          <Form.Item name="prompt" label="系统提示词" extra="用于翻译和文风统一；后端会自动附加代码/链接保护约束。">
            <Input.TextArea rows={6} maxLength={20000} showCount placeholder={DEFAULT_TRANSLATION_PROMPT} />
          </Form.Item>
          <Space align="start" wrap>
            <Form.Item name="temperature" label="Temperature（可选）">
              <InputNumber min={0} max={2} step={0.1} placeholder="留空使用默认值" style={{ width: 210 }} />
            </Form.Item>
            <Form.Item name="maxTokens" label="输出 Token 上限（可选）">
              <InputNumber min={1} max={32768} precision={0} placeholder="留空使用默认值" style={{ width: 210 }} />
            </Form.Item>
          </Space>
        </Card>

        <Button type="primary" htmlType="submit" loading={save.isPending} style={{ marginTop: 20 }}>
          保存 AI 配置
        </Button>
      </Form>
    </Space>
  );
}
