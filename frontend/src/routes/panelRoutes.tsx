import { lazy } from 'react';
import type { ComponentType } from 'react';
import {
  ApiOutlined,
  ControlOutlined,
  SafetyOutlined,
  NotificationOutlined,
  UserOutlined,
  LinkOutlined,
  GiftOutlined,
  DeploymentUnitOutlined,
  MonitorOutlined,
  SyncOutlined,
  ReadOutlined,
  OrderedListOutlined,
  ClusterOutlined,
  CloudServerOutlined,
  CrownOutlined,
  DashboardOutlined,
  ExportOutlined,
  FileSearchOutlined,
  GlobalOutlined,
  ImportOutlined,
  SettingOutlined,
  SwapOutlined,
  TagsOutlined,
  TeamOutlined,
  ToolOutlined,
} from '@ant-design/icons';

const AccessGuidePage = lazy(() => import('@/pages/access-guide/AccessGuidePage'));
const IndexPage = lazy(() => import('@/pages/index/IndexPage'));
const InboundsPage = lazy(() => import('@/pages/inbounds/InboundsPage'));
const ClientsPage = lazy(() => import('@/pages/clients/ClientsPage'));
const GroupsPage = lazy(() => import('@/pages/groups/GroupsPage'));
const NodesPage = lazy(() => import('@/pages/nodes/NodesPage'));
const HostsPage = lazy(() => import('@/pages/hosts/HostsPage'));
const ServiceHostsPage = lazy(() => import('@/pages/service-hosts/ServiceHostsPage'));
const TrafficDiagnosticsPage = lazy(
  () => import('@/pages/traffic-diagnostics/TrafficDiagnosticsPage'),
);
const NodePrioritiesPage = lazy(() => import('@/pages/subscriptions/NodePrioritiesPage'));
const CommercePage = lazy(() => import('@/pages/commerce/CommercePage'));
const SettingsPage = lazy(() => import('@/pages/settings/SettingsPage'));
const XrayPage = lazy(() => import('@/pages/xray/XrayPage'));
const ApiDocsPage = lazy(() => import('@/pages/api-docs/ApiDocsPage'));
const SponsorsPage = lazy(() => import('@/pages/sponsors/SponsorsPage'));

export const PANEL_GROUPS = [
  { key: 'users', icon: TeamOutlined },
  { key: 'subscriptions', icon: GlobalOutlined },
  { key: 'services', icon: DeploymentUnitOutlined },
  { key: 'operations', icon: MonitorOutlined },
  { key: 'system', icon: ControlOutlined },
  { key: 'help', icon: ReadOutlined },
] as const;

export interface PanelRoute {
  group: (typeof PANEL_GROUPS)[number]['key'];
  path: string;
  titleKey: string;
  icon: ComponentType;
  component: ComponentType;
}

// Query destinations reuse their existing document route, including old bookmarks.
export const PANEL_NAVIGATION: PanelRoute[] = [
  {
    group: 'users',
    path: '/commerce',
    titleKey: 'menu.portalAccounts',
    icon: UserOutlined,
    component: CommercePage,
  },
  {
    group: 'users',
    path: '/clients',
    titleKey: 'menu.clients',
    icon: TeamOutlined,
    component: ClientsPage,
  },
  {
    group: 'users',
    path: '/groups',
    titleKey: 'menu.groups',
    icon: TagsOutlined,
    component: GroupsPage,
  },
  {
    group: 'users',
    path: '/commerce?tab=plans',
    titleKey: 'pages.commerce.plans',
    icon: TagsOutlined,
    component: CommercePage,
  },
  {
    group: 'users',
    path: '/commerce?tab=invitations',
    titleKey: 'pages.commerce.invitations',
    icon: GiftOutlined,
    component: CommercePage,
  },
  {
    group: 'subscriptions',
    path: '/hosts',
    titleKey: 'menu.hosts',
    icon: GlobalOutlined,
    component: HostsPage,
  },
  {
    group: 'subscriptions',
    path: '/commerce?tab=external',
    titleKey: 'pages.subscriptionCompat.sources',
    icon: LinkOutlined,
    component: CommercePage,
  },
  {
    group: 'subscriptions',
    path: '/node-priorities',
    titleKey: 'pages.subscriptionCompat.nodePriorities',
    icon: OrderedListOutlined,
    component: NodePrioritiesPage,
  },
  {
    group: 'subscriptions',
    path: '/commerce?tab=policy',
    titleKey: 'pages.subscriptionCompat.policy',
    icon: ControlOutlined,
    component: CommercePage,
  },
  {
    group: 'services',
    path: '/service-hosts',
    titleKey: 'menu.serviceHosts',
    icon: CloudServerOutlined,
    component: ServiceHostsPage,
  },
  {
    group: 'services',
    path: '/nodes',
    titleKey: 'menu.nodes',
    icon: ClusterOutlined,
    component: NodesPage,
  },
  {
    group: 'services',
    path: '/inbounds',
    titleKey: 'menu.inbounds',
    icon: ImportOutlined,
    component: InboundsPage,
  },
  {
    group: 'services',
    path: '/routing',
    titleKey: 'menu.routing',
    icon: SwapOutlined,
    component: XrayPage,
  },
  {
    group: 'services',
    path: '/outbound',
    titleKey: 'menu.outbounds',
    icon: ExportOutlined,
    component: XrayPage,
  },
  {
    group: 'services',
    path: '/xray',
    titleKey: 'menu.xray',
    icon: ToolOutlined,
    component: XrayPage,
  },
  {
    group: 'operations',
    path: '/',
    titleKey: 'menu.dashboard',
    icon: DashboardOutlined,
    component: IndexPage,
  },
  {
    group: 'operations',
    path: '/commerce?tab=runtime',
    titleKey: 'pages.commerce.runtime',
    icon: SyncOutlined,
    component: CommercePage,
  },
  {
    group: 'operations',
    path: '/traffic-diagnostics',
    titleKey: 'pages.trafficDiagnostics.title',
    icon: FileSearchOutlined,
    component: TrafficDiagnosticsPage,
  },
  {
    group: 'system',
    path: '/commerce?tab=portal-content',
    titleKey: 'pages.commerce.portalContent',
    icon: NotificationOutlined,
    component: CommercePage,
  },
  {
    group: 'system',
    path: '/commerce?tab=settings',
    titleKey: 'menu.portalSettings',
    icon: SettingOutlined,
    component: CommercePage,
  },
  {
    group: 'system',
    path: '/commerce?tab=security',
    titleKey: 'pages.commerce.security',
    icon: SafetyOutlined,
    component: CommercePage,
  },
  {
    group: 'system',
    path: '/settings',
    titleKey: 'menu.settings',
    icon: SettingOutlined,
    component: SettingsPage,
  },
  {
    group: 'help',
    path: '/access-guide',
    titleKey: 'menu.accessGuide',
    icon: ReadOutlined,
    component: AccessGuidePage,
  },
  {
    group: 'help',
    path: '/api-docs',
    titleKey: 'menu.apiDocs',
    icon: ApiOutlined,
    component: ApiDocsPage,
  },
  {
    group: 'help',
    path: '/sponsors',
    titleKey: 'menu.sponsors',
    icon: CrownOutlined,
    component: SponsorsPage,
  },
];

export function panelDestination(pathname: string, search: string) {
  if (pathname !== '/commerce') return pathname || '/';
  const params = new URLSearchParams(search);
  const candidate = `/commerce?tab=${params.get('tab')}`;
  return !Number(params.get('account')) && PANEL_NAVIGATION.some((item) => item.path === candidate)
    ? candidate
    : '/commerce';
}

export function panelLink(path: string) {
  return path === '/hosts' ? '/hosts?view=nodes' : path;
}

export const PANEL_ROUTES = PANEL_NAVIGATION.filter((route) => !route.path.includes('?'));
export const PANEL_ROUTE_PATHS = PANEL_ROUTES.map((route) => route.path);

export const PANEL_TITLE_KEYS: Record<string, string> = Object.fromEntries(
  PANEL_NAVIGATION.map((route) => [route.path, route.titleKey]),
);
