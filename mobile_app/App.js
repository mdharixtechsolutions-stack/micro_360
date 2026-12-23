import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { AuthProvider, useAuth } from './src/context/AuthContext';
import { COLORS } from './src/utils/theme';

import LoginScreen from './src/screens/LoginScreen';
import AdminDashboardScreen from './src/screens/admin/AdminDashboardScreen';
import ApprovalScreen from './src/screens/admin/ApprovalScreen';
import AdminOperationsScreen from './src/screens/admin/AdminOperationsScreen';
import AdminReportsScreen from './src/screens/admin/AdminReportsScreen';
import MoreScreen from './src/screens/admin/MoreScreen';
import LoanEntryScreen from './src/screens/admin/LoanEntryScreen';
import AccountsScreen from './src/screens/admin/AccountsScreen';
import StaffRoleScreen from './src/screens/admin/StaffRoleScreen';
import MasterScreen from './src/screens/admin/MasterScreen';
import AttendanceScreen from './src/screens/AttendanceScreen';
import AgentRouteScreen from './src/screens/agent/AgentRouteScreen';
import AgentCollectionScreen from './src/screens/agent/AgentCollectionScreen';
import SurveyEntryScreen from './src/screens/agent/SurveyEntryScreen';
import CashHandoverTallyScreen from './src/screens/agent/CashHandoverTallyScreen';
import OfflineQueueScreen from './src/screens/agent/OfflineQueueScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

function TabIcon({ name, focused, color }) {
  return (
    <View style={[styles.glyphBox, focused && styles.glyphBoxActive]}>
      <MaterialCommunityIcons name={name} size={21} color={focused ? COLORS.primary : color} />
    </View>
  );
}

const sharedTabOptions = {
  headerStyle: { backgroundColor: COLORS.surface },
  headerTintColor: COLORS.slate900,
  headerTitleStyle: { fontSize: 17, fontWeight: '700' },
  headerShadowVisible: false,
  tabBarActiveTintColor: COLORS.primary,
  tabBarInactiveTintColor: COLORS.slate500,
  tabBarLabelStyle: { fontSize: 10, fontWeight: '700', marginTop: 1 },
  tabBarItemStyle: { paddingTop: 5 },
  tabBarStyle: { height: 66, paddingTop: 4, paddingBottom: 5, backgroundColor: COLORS.surface, borderTopColor: COLORS.border, borderTopWidth: 1, elevation: 10 },
  tabBarHideOnKeyboard: true
};

function AdminTabs() {
  const { screenPermissions = {}, roleCode } = useAuth();
  const hasScreenMatrix = Object.keys(screenPermissions).length > 0;
  const canAccess = (screenKey) => roleCode === 'SUPER_ADMIN' || !hasScreenMatrix || Boolean(screenPermissions[screenKey]?.access);
  const canGroupLoans = canAccess('entry.group_loan');
  const canIndividualLoans = canAccess('entry.individual_loan');
  return (
    <Tab.Navigator
      screenOptions={sharedTabOptions}
    >
      <Tab.Screen
        name="Dashboard"
        component={AdminDashboardScreen}
        options={{ tabBarButton: canAccess('dashboard') ? undefined : () => null, tabBarIcon: ({ focused, color }) => <TabIcon name={focused ? 'view-dashboard' : 'view-dashboard-outline'} focused={focused} color={color} /> }}
      />
      <Tab.Screen
        name="Approvals"
        component={ApprovalScreen}
        options={{ tabBarButton: canAccess('pending_list') ? undefined : () => null, tabBarIcon: ({ focused, color }) => <TabIcon name={focused ? 'clipboard-check' : 'clipboard-check-outline'} focused={focused} color={color} /> }}
      />
      <Tab.Screen
        name="Loan Entry"
        component={LoanEntryScreen}
        options={{ tabBarButton: canGroupLoans || canIndividualLoans ? undefined : () => null, tabBarIcon: ({ focused, color }) => <TabIcon name={focused ? 'file-document-edit' : 'file-document-edit-outline'} focused={focused} color={color} /> }}
      />
      <Tab.Screen
        name="Billing"
        component={AgentCollectionScreen}
        options={{ tabBarButton: canAccess('billing.emi_collection') ? undefined : () => null, tabBarIcon: ({ focused, color }) => <TabIcon name="cash-multiple" focused={focused} color={color} /> }}
      />
      <Tab.Screen
        name="More"
        component={MoreScreen}
        options={{ tabBarIcon: ({ focused, color }) => <TabIcon name="dots-horizontal" focused={focused} color={color} /> }}
      />
      <Tab.Screen name="Operations" component={AdminOperationsScreen} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Reports" component={AdminReportsScreen} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Accounts" component={AccountsScreen} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Staff" component={StaffRoleScreen} initialParams={{ section: 'STAFF' }} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Roles" component={StaffRoleScreen} initialParams={{ section: 'ROLES' }} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Location / Center Master" component={MasterScreen} initialParams={{ masterType: 'LOCATIONS' }} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Group Master" component={MasterScreen} initialParams={{ masterType: 'GROUPS' }} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Scheme Master" component={MasterScreen} initialParams={{ masterType: 'SCHEMES' }} options={{ tabBarButton: () => null }} />
      <Tab.Screen name="Attendance" component={AttendanceScreen} options={{ tabBarButton: () => null }} />
    </Tab.Navigator>
  );
}

function AgentTabs() {
  const { pendingSyncCount } = useAuth();
  return (
    <Tab.Navigator
      screenOptions={sharedTabOptions}
    >
      <Tab.Screen
        name="Route"
        component={AgentRouteScreen}
        options={{ tabBarIcon: ({ focused, color }) => <TabIcon name="map-marker-path" focused={focused} color={color} /> }}
      />
      <Tab.Screen
        name="Spot Billing"
        component={AgentCollectionScreen}
        options={{ tabBarIcon: ({ focused, color }) => <TabIcon name="receipt" focused={focused} color={color} /> }}
      />
      <Tab.Screen
        name="Survey"
        component={SurveyEntryScreen}
        options={{ tabBarIcon: ({ focused, color }) => <TabIcon name="clipboard-list-outline" focused={focused} color={color} /> }}
      />
      <Tab.Screen
        name="Cash Tally"
        component={CashHandoverTallyScreen}
        options={{ tabBarIcon: ({ focused, color }) => <TabIcon name="bank-transfer" focused={focused} color={color} /> }}
      />
      <Tab.Screen
        name="Sync Queue"
        component={OfflineQueueScreen}
        options={{
          tabBarBadge: pendingSyncCount > 0 ? pendingSyncCount : undefined,
          tabBarIcon: ({ focused, color }) => <TabIcon name="cloud-sync-outline" focused={focused} color={color} />
        }}
      />
      <Tab.Screen
        name="Attendance"
        component={AttendanceScreen}
        options={{ tabBarIcon: ({ focused, color }) => <TabIcon name="calendar-check-outline" focused={focused} color={color} /> }}
      />
    </Tab.Navigator>
  );
}

function RootNavigator() {
  const { user, loading, isAdmin } = useAuth();

  if (loading) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator size="large" color={COLORS.primary} />
        <Text style={styles.splashText}>Loading Micro360 Mobile...</Text>
      </View>
    );
  }

  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {!user ? (
          <Stack.Screen name="Login" component={LoginScreen} />
        ) : isAdmin ? (
          <Stack.Screen name="AdminHome" component={AdminTabs} />
        ) : (
          <Stack.Screen name="AgentHome" component={AgentTabs} />
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <RootNavigator />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.bg },
  splashText: { marginTop: 10, fontSize: 13, fontWeight: '600', color: COLORS.slate500 },
  glyphBox: {
    minWidth: 48,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center'
  },
  glyphBoxActive: { backgroundColor: COLORS.primarySoft }
});
