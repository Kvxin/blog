import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Descriptions, Form, Input, Modal, Space, Tag, Typography } from 'antd';
import type { MediaRecord, MediaConfig } from '@blog/contracts';
import { request, errorMessage } from '../../lib/api-client';
import { MediaBrowser } from './MediaBrowser';

export function MediaPage() {
  const config = useQuery({ queryKey: ['media-config'], queryFn: () => request<MediaConfig>('/media/config') });
  const client = useQueryClient();
  const { message } = App.useApp();
  const [editing, setEditing] = useState<MediaRecord>();
  const [form] = Form.useForm<{ alt: string }>();
  const mutation = useMutation({
    mutationFn: (alt: string) => request(`/media/${editing!.id}`, { method: 'PATCH', body: { alt } }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['media'] });
      setEditing(undefined);
      message.success('图片说明已更新');
    },
    onError: (error) => message.error(errorMessage(error)),
  });
  return (
    <Space orientation="vertical" size="large" className="full-width">
      <Typography.Title level={2}>素材库</Typography.Title>
      <Alert
        type="info"
        showIcon
        title="图片统一存储到 Cloudflare R2（目录前缀 blog/）"
        description="支持 JPG、PNG、WebP、GIF、AVIF、ICO，单张最大 10 MB。通过边缘路由 /cdn/ 或自定义 R2 公网域名长期不可变缓存分发。"
      />
      {config.isError && <Alert type="error" title={errorMessage(config.error)} />}
      {config.data && (
        <Descriptions
          size="small"
          column={{ xs: 1, sm: 2 }}
          items={[
            { key: 'provider', label: '存储驱动', children: <Tag color="blue">Cloudflare R2</Tag> },
            { key: 'bucket', label: '存储桶', children: config.data.bucket },
            { key: 'prefix', label: '目录前缀', children: config.data.prefix },
            { key: 'publicBaseUrl', label: '访问前缀', children: config.data.publicBaseUrl },
            {
              key: 'ready',
              label: '绑定状态',
              children: <Tag color={config.data.configured ? 'success' : 'error'}>{config.data.configured ? 'R2 已绑定' : 'R2 未绑定'}</Tag>,
            },
          ]}
        />
      )}
      <MediaBrowser onEditAlt={(image) => { setEditing(image); form.setFieldsValue({ alt: image.alt }); }} />
      <Modal title="图片说明" open={!!editing} onCancel={() => setEditing(undefined)} onOk={() => form.submit()} confirmLoading={mutation.isPending}>
        <Form form={form} onFinish={(values) => mutation.mutate(values.alt)} layout="vertical">
          <Form.Item name="alt" label="替代文本 / 图片说明"><Input maxLength={300} /></Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
