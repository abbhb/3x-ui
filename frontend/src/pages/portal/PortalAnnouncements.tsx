import { useState } from 'react';
import { RightOutlined } from '@ant-design/icons';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Space, Spin } from 'antd';
import { useTranslation } from 'react-i18next';
import { portalRequest, PortalRequestError } from '@/api/commerce';
import AnnouncementHTML from '@/pages/commerce/AnnouncementHTML';
import { date } from '@/pages/commerce/commerceFormat';
import { AnnouncementPageSchema, AnnouncementSchema } from '@/schemas/commerce';

export function announcementListOptions(token: string, page: number) {
  return queryOptions({
    queryKey: ['portal', token, 'announcements', page],
    queryFn: () => portalRequest(`announcements?page=${page}`, AnnouncementPageSchema, token),
    staleTime: 0,
    retry: false,
  });
}

export default function PortalAnnouncements({
  token,
  announcementID,
}: {
  token: string;
  announcementID?: string;
}) {
  const { t } = useTranslation();
  const l = (key: string) => t('pages.commerce.' + key);
  const [page, setPage] = useState(1);
  const list = useQuery({
    ...announcementListOptions(token, page),
    enabled: !announcementID,
  });
  const article = useQuery({
    queryKey: ['portal', token, 'announcements', 'article', announcementID],
    queryFn: () => portalRequest(`announcements/${announcementID}`, AnnouncementSchema, token),
    enabled: !!announcementID,
    staleTime: 0,
    retry: false,
  });

  if (announcementID) {
    return (
      <div className="portal-announcements">
        <a className="portal-announcements__back" href="#/announcements">
          {l('backToAnnouncements')}
        </a>
        {article.isPending ? (
          <Spin />
        ) : article.error ? (
          <Alert
            type="warning"
            showIcon
            title={
              article.error instanceof PortalRequestError && article.error.status === 404
                ? l('announcementUnavailable')
                : l('failed')
            }
          />
        ) : (
          article.data && (
            <article className="portal-announcement">
              <header>
                <h2>{article.data.title}</h2>
                <span>{date(article.data.published_at)}</span>
              </header>
              <AnnouncementHTML html={article.data.body_html} />
            </article>
          )
        )}
      </div>
    );
  }

  return (
    <div className="portal-announcements">
      {list.isPending ? (
        <Spin />
      ) : list.error ? (
        <Alert type="error" showIcon title={l('failed')} />
      ) : list.data?.items.length ? (
        <ul className="portal-announcements__list">
          {list.data.items.map((notice) => (
            <li key={notice.id}>
              <a href={'#/announcements/' + notice.id}>
                <span>
                  <strong>{notice.title}</strong>
                  <span>{date(notice.published_at)}</span>
                </span>
                <RightOutlined aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <div className="portal-empty">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={l('noAnnouncements')} />
        </div>
      )}
      {(page > 1 || list.data?.has_more) && (
        <Space>
          <Button disabled={page === 1 || list.isFetching} onClick={() => setPage(page - 1)}>
            {l('previous')}
          </Button>
          <Button
            disabled={!list.data?.has_more || list.isFetching}
            onClick={() => setPage(page + 1)}
          >
            {l('next')}
          </Button>
        </Space>
      )}
    </div>
  );
}
