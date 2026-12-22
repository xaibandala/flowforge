import { useState } from 'react';
import { Link as RouterLink, NavLink, Outlet } from 'react-router';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Typography from '@mui/material/Typography';
import {
  Activity,
  KeyRound,
  LayoutDashboard,
  LogOut,
  type LucideIcon,
  Settings,
  Workflow,
} from 'lucide-react';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { useAuth } from '@/features/auth/auth-provider';
import { useWorkspace } from '@/features/workspaces/workspace-provider';
import { Breadcrumbs } from './breadcrumbs';

interface NavItem {
  label: string;
  icon: LucideIcon;
  to: string;
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', icon: LayoutDashboard, to: '/' },
  { label: 'Workflows', icon: Workflow, to: '/workflows' },
  { label: 'Executions', icon: Activity, to: '/executions' },
  { label: 'Credentials', icon: KeyRound, to: '/credentials' },
  { label: 'Settings', icon: Settings, to: '/settings' },
];

const SIDEBAR_WIDTH = 240;
const HEADER_HEIGHT = 56;

export function AppShell() {
  const { session, signOut } = useAuth();
  const { workspace, select } = useWorkspace();
  const [logoutError, setLogoutError] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh' }}>
      <Box
        component="a"
        href="#main-content"
        sx={{
          position: 'absolute',
          left: -9999,
          zIndex: 'tooltip',
          p: 2,
          bgcolor: 'background.paper',
          '&:focus': { left: 8, top: 8 },
        }}
      >
        Skip to content
      </Box>

      <Box
        component="aside"
        sx={{
          display: { xs: 'none', md: 'flex' },
          flexDirection: 'column',
          width: SIDEBAR_WIDTH,
          flexShrink: 0,
          borderRight: 1,
          borderColor: 'divider',
          bgcolor: 'background.paper',
        }}
      >
        <Box
          sx={{
            height: HEADER_HEIGHT,
            display: 'flex',
            alignItems: 'center',
            gap: 1.25,
            px: 2.5,
            borderBottom: 1,
            borderColor: 'divider',
          }}
        >
          <img src="/favicon.svg" alt="" width={24} height={24} />
          <Typography sx={{ fontWeight: 600, letterSpacing: '-0.01em' }}>FlowForge</Typography>
        </Box>
        <Box component="nav" aria-label="Main" sx={{ p: 1.5 }}>
          <List disablePadding sx={{ display: 'grid', gap: 0.5 }}>
            {NAV_ITEMS.map((item) => (
              <NavEntry key={item.label} item={item} />
            ))}
          </List>
        </Box>
      </Box>

      <Box sx={{ display: 'flex', minWidth: 0, flex: 1, flexDirection: 'column' }}>
        <Box
          component="header"
          sx={{
            position: 'sticky',
            top: 0,
            zIndex: 'appBar',
            height: HEADER_HEIGHT,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 1.5,
            px: { xs: 2, md: 4 },
            borderBottom: 1,
            borderColor: 'divider',
            bgcolor: 'background.paper',
          }}
        >
          <Box sx={{ display: { md: 'none' } }}>
            <img src="/favicon.svg" alt="" width={24} height={24} />
          </Box>
          <Select
            size="small"
            value={workspace?.id ?? ''}
            onChange={(event) => select(event.target.value)}
            inputProps={{ 'aria-label': 'Active workspace' }}
            sx={{ minWidth: 160, maxWidth: 240, fontWeight: 500, fontSize: '0.875rem' }}
          >
            {session?.workspaces.map((item) => (
              <MenuItem key={item.id} value={item.id}>
                {item.name}
              </MenuItem>
            ))}
          </Select>
          <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: 1 }}>
            {session && (
              <Typography
                variant="body2"
                color="text.secondary"
                noWrap
                title={session.user.email}
                sx={{ display: { xs: 'none', sm: 'block' }, maxWidth: 220 }}
              >
                {session.user.name || session.user.email}
              </Typography>
            )}
            <ThemeToggle />
            <Button
              variant="outlined"
              color="inherit"
              size="small"
              disabled={signingOut}
              startIcon={<LogOut size={16} />}
              aria-label="Sign out"
              sx={{ borderColor: 'divider' }}
              onClick={() => {
                setSigningOut(true);
                void signOut()
                  .catch(() => setLogoutError('Could not sign out. Try again.'))
                  .finally(() => setSigningOut(false));
              }}
            >
              <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
                {signingOut ? 'Signing out...' : 'Sign out'}
              </Box>
            </Button>
          </Box>
        </Box>
        {logoutError && (
          <Alert severity="error" square>
            {logoutError}
          </Alert>
        )}
        {session && !session.user.emailVerified && (
          <Alert severity="info" square>
            Check your inbox to verify your email.{' '}
            <Link component={RouterLink} to="/settings">
              Resend verification
            </Link>
          </Alert>
        )}
        <Box
          component="nav"
          aria-label="Mobile"
          sx={{
            display: { xs: 'flex', md: 'none' },
            gap: 0.5,
            overflowX: 'auto',
            px: 1,
            py: 1,
            borderBottom: 1,
            borderColor: 'divider',
          }}
        >
          {NAV_ITEMS.map((item) => (
            <NavEntry key={item.label} item={item} compact />
          ))}
        </Box>
        <Box
          component="main"
          id="main-content"
          sx={{ flex: 1, px: { xs: 2, md: 4 }, py: { xs: 3, md: 4 } }}
        >
          <Breadcrumbs />
          <Outlet />
        </Box>
      </Box>
    </Box>
  );
}

function NavEntry({ item, compact = false }: { item: NavItem; compact?: boolean }) {
  const Icon = item.icon;
  return (
    <ListItemButton
      component={NavLink}
      to={item.to}
      end={item.to === '/'}
      sx={{
        py: compact ? 0.75 : 1,
        px: 1.5,
        flexGrow: 0,
        color: 'text.secondary',
        whiteSpace: 'nowrap',
      }}
    >
      <ListItemIcon sx={{ minWidth: compact ? 28 : 34, color: 'inherit' }}>
        <Icon size={18} aria-hidden />
      </ListItemIcon>
      <ListItemText
        primary={item.label}
        slotProps={{ primary: { sx: { fontSize: '0.875rem', fontWeight: 500 } } }}
      />
    </ListItemButton>
  );
}
