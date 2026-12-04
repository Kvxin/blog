import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Descriptions, Space, Spin, Tag, Typography } from 'antd';
import { getHealth } from '../../lib/api-client';

export function DashboardPage() {
  const health = useQuery({ queryKey: ['health'], queryFn: getHealth });
  return (
    <Space orientation="vertical" size="large" className="full-width">
      <div>
        <Typography.Title level={2}>系统概览</Typography.Title>
        <Typography.Paragraph type="secondary">
          Astro SSR 前台 · Ant Design 后台 · Cloudflare Workers + D1 + KV + R2 + Workers AI
        </Typography.Paragraph>
      </div>
      <Card title="Cloudflare 运行服务状态" extra={<Button onClick={() => void health.refetch()} loading={health.isFetching}>刷新</Button>}>
        {health.isPending ? <Spin tip="正在检查 API" /> : health.isError ? (
          <Alert type="error" showIcon title="无法连接 API" description="请检查 Cloudflare Worker /wrangler dev 是否运行以及 /api/ 路由配置。" />
        ) : (
          <Descriptions column={{ xs: 1, sm: 2 }} items={[
            { key: 'api', label: 'Workers API', children: <Tag color="success">正常</Tag> },
            { key: 'db', label: 'D1 数据库', children: <Tag color={health.data.database === 'up' ? 'success' : 'error'}>{health.data.database === 'up' ? '已连接' : '异常'}</Tag> },
            { key: 'kv', label: 'Workers KV（快照/会话）', children: <Tag color={health.data.kv === 'up' ? 'success' : 'error'}>{health.data.kv === 'up' ? '已绑定' : '异常'}</Tag> },
            { key: 'r2', label: 'R2 对象存储（图床/快照）', children: <Tag color={health.data.r2 === 'up' ? 'success' : 'error'}>{health.data.r2 === 'up' ? '已绑定' : '异常'}</Tag> },
            { key: 'ai', label: 'Workers AI', children: <Tag color={health.data.workersAi ? 'processing' : 'default'}>{health.data.workersAi ? '已绑定（免费额度可用）' : '未绑定'}</Tag> },
            { key: 'time', label: '检查时间', children: new Date(health.data.timestamp).toLocaleString('zh-CN') },
          ]} />
        )}
      </Card>
      <Card title="日常发布工作流">
        <Typography.Paragraph>
          所有内容存储在 Cloudflare D1，图片直传至 R2 并通过 <code>/cdn/</code> 长期缓存分发。修改或新增已发布内容后，前往「发布管理」点击一键发布即可将快照原子写入 KV 全球生效。
        </Typography.Paragraph>
      </Card>
    </Space>
  );
}
