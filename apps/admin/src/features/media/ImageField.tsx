import { useQuery } from '@tanstack/react-query';
import { Image, Input, Space } from 'antd';
import type { MediaConfig } from '@blog/contracts';
import { request } from '../../lib/api-client';
import { ImagePicker } from './ImagePicker';

function isTrustedMediaUrl(src: string | null | undefined, config?: MediaConfig): boolean {
  if (!src) return false;
  const prefix = config?.prefix || 'blog/';
  const base = (config?.publicBaseUrl || '/cdn').replace(/\/+$/, '');
  return src.startsWith(`/cdn/${prefix}`) || src.startsWith(`${base}/${prefix}`) || src.startsWith('https://');
}

export function ImageField({ value, onChange, id }: { value?: string | null; onChange?: (url: string) => void; id?: string }) {
  const mediaConfig = useQuery({
    queryKey: ['media-config'],
    queryFn: () => request<MediaConfig>('/media/config'),
    staleTime: 300_000,
  });
  const trusted = isTrustedMediaUrl(value, mediaConfig.data);
  return (
    <Space orientation="vertical" className="full-width">
      <Input
        id={id}
        value={value ?? ''}
        onChange={(event) => onChange?.(event.target.value)}
        maxLength={2048}
        placeholder="选择或上传图片后自动填入 R2 / HTTPS 地址"
      />
      <ImagePicker onSelect={(image) => onChange?.(image.url)} />
      {trusted && <Image src={value!} alt="所选图片" height={120} referrerPolicy="no-referrer" />}
    </Space>
  );
}
