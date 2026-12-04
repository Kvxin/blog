import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, Space, Spin, Switch, Typography } from 'antd';
import type { SiteSettings, SiteSettingsInput } from '@blog/contracts';
import { DEFAULT_SITE_SETTINGS } from '@blog/contracts';
import { errorMessage, request } from '../../lib/api-client';

export function SettingsPage() {
  const query = useQuery({
    queryKey: ['site-settings'],
    queryFn: () => request<SiteSettings>('/settings'),
  });

  if (query.isPending) return <Spin />;
  if (query.isError) {
    return (
      <Alert
        type="error"
        title={errorMessage(query.error)}
        action={<Button onClick={() => void query.refetch()}>重试</Button>}
      />
    );
  }

  return <SettingsForm key={query.data.updatedAt ?? 'empty'} initial={query.data} />;
}

function SettingsForm({ initial }: { initial: SiteSettings }) {
  const [form] = Form.useForm<Omit<SiteSettingsInput, 'expectedUpdatedAt'>>();
  const client = useQueryClient();
  const { message } = App.useApp();

  const save = useMutation({
    mutationFn: (values: Omit<SiteSettingsInput, 'expectedUpdatedAt'>) =>
      request<SiteSettings>('/settings', {
        method: 'PUT',
        body: {
          ...values,
          cfWebAnalyticsToken: values.cfWebAnalyticsToken ?? '',
          expectedUpdatedAt: initial.updatedAt,
        } satisfies SiteSettingsInput,
      }),
    onSuccess: (next) => {
      client.setQueryData(['site-settings'], next);
      message.success('站点设置已保存并实时同步到 KV 边缘配置');
    },
    onError: (error) => message.error(errorMessage(error)),
  });

  return (
    <Space orientation="vertical" size="large" className="full-width">
      <Typography.Title level={2}>站点设置</Typography.Title>
      <Alert
        type="info"
        showIcon
        title="站点设置保存在 Cloudflare D1，并实时同步到 Workers KV"
        description="保存后会立即更新线上博客页头、页脚、Hero 标语与 Cloudflare Web Analytics（如已有线上快照会自动刷新缓存版本号）。"
      />
      <Form
        form={form}
        layout="vertical"
        initialValues={initial}
        onFinish={(values) => save.mutate(values)}
      >
        <Card title="基础信息">
          <Form.Item name="siteTitle" label="站点标题" rules={[{ required: true, message: '请输入站点标题' }]}>
            <Input maxLength={80} placeholder={DEFAULT_SITE_SETTINGS.siteTitle} />
          </Form.Item>
          <Form.Item name="siteDescriptionZh" label="站点简介（中文）">
            <Input.TextArea rows={2} maxLength={300} placeholder={DEFAULT_SITE_SETTINGS.siteDescriptionZh} />
          </Form.Item>
          <Form.Item name="siteDescriptionEn" label="Site Description (English)">
            <Input.TextArea rows={2} maxLength={300} placeholder={DEFAULT_SITE_SETTINGS.siteDescriptionEn} />
          </Form.Item>
          <Form.Item name="heroStatementZh" label="首页 Hero 标语（中文）">
            <Input.TextArea rows={2} maxLength={300} placeholder={DEFAULT_SITE_SETTINGS.heroStatementZh} />
          </Form.Item>
          <Form.Item name="heroStatementEn" label="Home Hero Statement (English)">
            <Input.TextArea rows={2} maxLength={300} placeholder={DEFAULT_SITE_SETTINGS.heroStatementEn} />
          </Form.Item>
        </Card>

        <Card title="社交链接、主题与统计" style={{ marginTop: 20 }}>
          <Form.Item
            name="githubUrl"
            label="GitHub 链接"
            rules={[{ pattern: /^(?:https:\/\/.*)?$/, message: '请使用 https:// 开头' }]}
          >
            <Input maxLength={500} placeholder={DEFAULT_SITE_SETTINGS.githubUrl} />
          </Form.Item>
          <Form.Item
            name="bilibiliUrl"
            label="Bilibili 链接"
            rules={[{ pattern: /^(?:https:\/\/.*)?$/, message: '请使用 https:// 开头' }]}
          >
            <Input maxLength={500} placeholder={DEFAULT_SITE_SETTINGS.bilibiliUrl} />
          </Form.Item>
          <Form.Item
            name="enableThemeToggle"
            label="启用前台浅色 / 深色主题切换器"
            valuePropName="checked"
            extra="开启后将在前台导航栏显示 ThemeSelect 下拉切换控件。"
          >
            <Switch />
          </Form.Item>
          <Form.Item
            name="cfWebAnalyticsToken"
            label="Cloudflare Web Analytics Token（可选）"
            extra="填入 Cloudflare Dashboard -> Web Analytics 获得的 32 位十六进制站点 Token，留空不注入统计脚本。"
            rules={[
              {
                pattern: /^(?:[a-f0-9]{32})?$/i,
                message: '请输入 32 位十六进制字符或留空',
              },
            ]}
          >
            <Input maxLength={32} placeholder="留空则禁用统计脚本" autoComplete="off" />
          </Form.Item>
        </Card>

        <Button type="primary" htmlType="submit" loading={save.isPending} style={{ marginTop: 20 }}>
          保存站点设置
        </Button>
      </Form>
    </Space>
  );
}
