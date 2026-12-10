import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Popconfirm,
  Segmented,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  Upload,
} from 'antd';
import { commerceRequest, emptyResponse, portalCoverURL } from '@/api/commerce';
import {
  AnnouncementPageSchema,
  AnnouncementSchema,
  SettingsViewSchema,
  type AnnouncementSummary,
} from '@/schemas/commerce';
import defaultCover from '@/pages/portal/bridge.webp';
import AnnouncementHTML from './AnnouncementHTML';
import { useLabel } from './CommerceForms';
import { date } from './commerceFormat';

const coverMaxBytes = 4 * 1024 * 1024;
const announcementQueries = ['commerce', 'announcements'] as const;

type AnnouncementInput = { title: string; body_html: string };

function AnnouncementEditor({ id, close }: { id?: number; close: () => void }) {
  const l = useLabel();
  const client = useQueryClient();
  const [form] = Form.useForm<AnnouncementInput>();
  const [view, setView] = useState('html');
  const html = Form.useWatch('body_html', form) || '';
  const queryKey = [...announcementQueries, 'article', id];
  const article = useQuery({
    queryKey,
    queryFn: () => commerceRequest(`announcements/${id}`, AnnouncementSchema),
    enabled: id !== undefined,
  });
  const save = useMutation({
    mutationFn: (input: AnnouncementInput) =>
      commerceRequest(
        id ? `announcements/${id}` : 'announcements',
        AnnouncementSchema,
        input,
        id ? 'PUT' : 'POST',
      ),
    onSuccess: (saved) => {
      client.setQueryData([...announcementQueries, 'article', saved.id], saved);
      void client.invalidateQueries({ queryKey: [...announcementQueries, 'list'] });
      close();
    },
  });

  return (
    <Modal
      open
      width={740}
      title={l(id ? 'editAnnouncement' : 'createAnnouncement')}
      footer={null}
      onCancel={() => {
        if (!save.isPending) close();
      }}
    >
      {id && article.isFetching ? (
        <Spin />
      ) : id && article.error ? (
        <Alert type="error" showIcon title={l('failed')} />
      ) : (
        <Form<AnnouncementInput>
          form={form}
          layout="vertical"
          initialValues={article.data}
          disabled={save.isPending}
          onFinish={(values) => save.mutate(values)}
          onFinishFailed={() => setView('html')}
        >
          {save.error && <Alert type="error" showIcon title={l('failed')} />}
          <Form.Item
            name="title"
            label={l('announcementTitle')}
            rules={[{ required: true, whitespace: true }]}
          >
            <Input maxLength={120} />
          </Form.Item>
          <Segmented
            aria-label={l('announcementBody')}
            value={view}
            onChange={setView}
            options={[
              { label: l('announcementHTML'), value: 'html' },
              { label: l('announcementPreview'), value: 'preview' },
            ]}
          />
          <Form.Item
            className="commerce-announcement-source"
            name="body_html"
            label={l('announcementBody')}
            extra={l('announcementHTMLHelp')}
            hidden={view !== 'html'}
            rules={[
              { required: true, whitespace: true },
              {
                validator: (_, value: string = '') =>
                  new TextEncoder().encode(value).length <= 512 * 1024
                    ? Promise.resolve()
                    : Promise.reject(new Error(l('announcementHTMLTooLarge'))),
              },
            ]}
          >
            <Input.TextArea rows={12} spellCheck={false} />
          </Form.Item>
          {view === 'preview' && (
            <div className="commerce-announcement-preview">
              <AnnouncementHTML html={html} />
            </div>
          )}
          <Space>
            <Button type="primary" htmlType="submit" loading={save.isPending}>
              {l(article.data?.published_at ? 'save' : 'saveAnnouncementDraft')}
            </Button>
            <Button onClick={close}>{l('cancel')}</Button>
          </Space>
        </Form>
      )}
    </Modal>
  );
}

export default function PortalContentAdmin() {
  const l = useLabel();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | 'new'>();
  const [largeCover, setLargeCover] = useState(false);
  const settings = useQuery({
    queryKey: ['commerce', 'settings'],
    queryFn: () => commerceRequest('settings', SettingsViewSchema),
  });
  const notices = useQuery({
    queryKey: [...announcementQueries, 'list', page],
    queryFn: () => commerceRequest(`announcements?page=${page}`, AnnouncementPageSchema),
  });
  const cover = useMutation({
    mutationFn: (file: File | null) => {
      if (!file) return commerceRequest('cover', emptyResponse, undefined, 'DELETE');
      const form = new FormData();
      form.append('image', file);
      return commerceRequest('cover', emptyResponse, form, 'PUT');
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ['commerce', 'settings'] }),
  });
  const publication = useMutation({
    mutationFn: (notice: AnnouncementSummary) =>
      commerceRequest(
        `announcements/${notice.id}/publication`,
        emptyResponse,
        { published: !notice.published_at },
        'PUT',
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: announcementQueries }),
  });
  const coverVersion = settings.data?.cover_updated_at ?? 0;

  return (
    <Space orientation="vertical" size="large" className="commerce-full">
      <Card title={l('portalCover')}>
        <div className="commerce-cover">
          <img
            src={coverVersion ? portalCoverURL(coverVersion, true) : defaultCover}
            alt={l('portalCover')}
          />
          <Space orientation="vertical" size="small">
            <Typography.Text type="secondary">{l('portalCoverHelp')}</Typography.Text>
            {(cover.error || largeCover || settings.error) && (
              <Alert
                type="error"
                showIcon
                title={l(settings.error ? 'failed' : 'portalCoverInvalid')}
              />
            )}
            <Space wrap>
              <Upload
                accept="image/jpeg,image/png,image/webp"
                showUploadList={false}
                disabled={cover.isPending}
                beforeUpload={(file) => {
                  const tooLarge = file.size > coverMaxBytes;
                  setLargeCover(tooLarge);
                  if (!tooLarge) cover.mutate(file);
                  return Upload.LIST_IGNORE;
                }}
              >
                <Button loading={cover.isPending}>{l('uploadPortalCover')}</Button>
              </Upload>
              {!!coverVersion && (
                <Popconfirm
                  title={l('resetPortalCover')}
                  onConfirm={() => {
                    setLargeCover(false);
                    cover.mutate(null);
                  }}
                  okText={l('confirm')}
                  cancelText={l('cancel')}
                >
                  <Button disabled={cover.isPending}>{l('resetPortalCover')}</Button>
                </Popconfirm>
              )}
            </Space>
          </Space>
        </div>
      </Card>

      <Card
        title={l('announcements')}
        extra={
          <Button type="primary" onClick={() => setEditing('new')}>
            {l('createAnnouncement')}
          </Button>
        }
      >
        {publication.error && <Alert type="error" showIcon title={l('failed')} />}
        {notices.error && <Alert type="error" showIcon title={l('failed')} />}
        <Table<AnnouncementSummary>
          rowKey="id"
          loading={notices.isFetching}
          dataSource={notices.data?.items ?? []}
          pagination={false}
          scroll={{ x: 560 }}
          locale={{ emptyText: l('noAnnouncements') }}
          columns={[
            { title: l('announcementTitle'), dataIndex: 'title' },
            {
              title: l('status'),
              render: (_, row) => (
                <Tag color={row.published_at ? 'success' : undefined}>
                  {l(row.published_at ? 'announcementPublished' : 'announcementDraft')}
                </Tag>
              ),
            },
            {
              title: l('announcementPublishedAt'),
              dataIndex: 'published_at',
              render: date,
            },
            {
              title: l('operation'),
              render: (_, row) => (
                <Space wrap>
                  <Button type="link" onClick={() => setEditing(row.id)}>
                    {l('editAnnouncement')}
                  </Button>
                  <Button
                    type="link"
                    disabled={publication.isPending}
                    loading={publication.isPending && publication.variables?.id === row.id}
                    onClick={() => publication.mutate(row)}
                  >
                    {l(row.published_at ? 'unpublishAnnouncement' : 'publishAnnouncement')}
                  </Button>
                </Space>
              ),
            },
          ]}
        />
        {(page > 1 || notices.data?.has_more) && (
          <Space>
            <Button disabled={page === 1 || notices.isFetching} onClick={() => setPage(page - 1)}>
              {l('previous')}
            </Button>
            <Button
              disabled={!notices.data?.has_more || notices.isFetching}
              onClick={() => setPage(page + 1)}
            >
              {l('next')}
            </Button>
          </Space>
        )}
      </Card>
      {editing !== undefined && (
        <AnnouncementEditor
          key={editing}
          id={editing === 'new' ? undefined : editing}
          close={() => setEditing(undefined)}
        />
      )}
    </Space>
  );
}
