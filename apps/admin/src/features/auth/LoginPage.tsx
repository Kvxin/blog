import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, Typography } from 'antd';
import { Navigate, useNavigate } from 'react-router-dom';
import { TurnstileWidget } from '../../components/TurnstileWidget';
import { errorMessage, getAuthConfig, login } from '../../lib/api-client';
import { useAuth } from './AuthProvider';

export function LoginPage() {
  const auth = useAuth();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [resetKey, setResetKey] = useState(0);

  const authConfig = useQuery({
    queryKey: ['auth-config'],
    queryFn: getAuthConfig,
    staleTime: 60_000,
  });

  if (auth.session) return <Navigate to="/" replace />;

  const turnstileEnabled = Boolean(authConfig.data?.turnstileEnabled && authConfig.data?.turnstileSiteKey);

  const submit = async (values: { email: string; password: string }) => {
    if (turnstileEnabled && !turnstileToken) {
      message.warning('请先完成人机验证');
      return;
    }
    setBusy(true);
    try {
      const session = await login(values.email, values.password, turnstileToken || undefined);
      client.setQueryData(['session'], session);
      navigate('/', { replace: true });
    } catch (error) {
      message.error(errorMessage(error));
      if (turnstileEnabled) {
        setResetKey((k) => k + 1);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-page">
      <Card className="login-card">
        <Typography.Title level={2}>Blog Console</Typography.Title>
        <Typography.Paragraph type="secondary">Kvxin Blog · Cloudflare Edge 后台 · 无公开注册</Typography.Paragraph>
        {authConfig.data?.needsInitialSetup && (
          <Alert
            type="info"
            showIcon
            title="等待初始化管理员账号"
            description="首次登录请使用部署环境变量（ADMIN_EMAIL / ADMIN_PASSWORD）预设的凭证，登录成功后将自动写入 D1 数据库。"
            style={{ marginBottom: 16 }}
          />
        )}
        <Form layout="vertical" onFinish={submit}>
          <Form.Item name="email" label="邮箱" rules={[{ required: true, type: 'email', message: '请输入邮箱' }]}>
            <Input autoComplete="username" maxLength={254} />
          </Form.Item>
          <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
            <Input.Password autoComplete="current-password" maxLength={256} />
          </Form.Item>
          {turnstileEnabled && authConfig.data?.turnstileSiteKey && (
            <TurnstileWidget
              siteKey={authConfig.data.turnstileSiteKey}
              onToken={setTurnstileToken}
              resetKey={resetKey}
            />
          )}
          <Button
            type="primary"
            htmlType="submit"
            block
            loading={busy}
            disabled={turnstileEnabled && !turnstileToken}
          >
            登录
          </Button>
        </Form>
      </Card>
    </main>
  );
}
