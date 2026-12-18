import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAuth } from '../context/AuthContext';
import { COLORS } from '../utils/theme';

import LoginScreen from '../screens/LoginScreen';
import AttendanceScreen from '../screens/AttendanceScreen';
import AdminDashboardScreen from '../screens/admin/AdminDashboardScreen';
import ApprovalScreen from '../screens/admin/ApprovalScreen';
import AdminOperationsScreen from '../screens/admin/AdminOperationsScreen';
import AdminReportsScreen from '../screens/admin/AdminReportsScreen';
import AgentRouteScreen from '../screens/agent/AgentRouteScreen';
import AgentCollectionScreen from '../screens/agent/AgentCollectionScreen';
import SurveyEntryScreen from '../screens/agent/SurveyEntryScreen';
import CashHandoverTallyScreen from '../screens/agent/CashHandoverTallyScreen';
import OfflineQueueScreen from '../screens/agent/OfflineQueueScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

function TabGlyph({ name, focused }) {
  return (
    <Icon
      name={name}
      size={24}
      color={focused ? COLORS.primary : COLORS.slate500}
    />
  );
}

const TAB_BAR_OPTIONS = {
  headerStyle: { backgroundColor: COLORS.primaryDark },
  headerTintColor: COLORS.white,
  tabBarActiveTintColor: COLORS.primary,
  tabBarInactiveTintColor: COLORS.slate500,
  tabBarStyle: {
    height: 68,
    paddingTop: 6,
    paddingBottom: 10,
    backgroundColor: COLORS.white,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0'
  },
  tabBarLabelStyle: { fontSize: 11, fontWeight: '700', marginTop: 2 }
};

function AdminTabs() {
  return (
    <Tab.Navigator screenOptions={TAB_BAR_OPTIONS}>
      <Tab.Screen
        name="Dashboard"
        component={AdminDashboardScreen}
        options={{ tabBarIcon: ({ focused }) => <TabGlyph name="view-dashboard" focused={focused} /> }}
      />
      <Tab.Screen
        name="Approvals"
        component={ApprovalScreen}
        options={{ tabBarIcon: ({ focused }) => <TabGlyph name="check-decagram" focused={focused} /> }}
      />
      <Tab.Screen
        name="Operations"
        component={AdminOperationsScreen}
        options={{ tabBarIcon: ({ focused }) => <TabGlyph name="briefcase-outline" focused={focused} /> }}
      />
      <Tab.Screen
        name="Reports"
        component={AdminReportsScreen}
        options={{ tabBarIcon: ({ focused }) => <TabGlyph name="chart-bar" focused={focused} /> }}
      />
      <Tab.Screen
        name="Attendance"
        component={AttendanceScreen}
        options={{ tabBarIcon: ({ focused }) => <TabGlyph name="camera-account" focused={focused} /> }}
      />
    </Tab.Navigator>
  );
}

function AgentTabs() {
  const { pendingSyncCount } = useAuth();
  return (
    <Tab.Navigator screenOptions={TAB_BAR_OPTIONS}>
      <Tab.Screen
        name="Route"
        component={AgentRouteScreen}
        options={{ tabBarIcon: ({ focused }) => <TabGlyph name="map-marker-path" focused={focused} /> }}
      />
      <Tab.Screen
        name="Spot Billing"
        component={AgentCollectionScreen}
        options={{ tabBarIcon: ({ focused }) => <TabGlyph name="cash-register" focused={focused} /> }}
      />
      <Tab.Screen
        name="Survey"
        component={SurveyEntryScreen}
        options={{ tabBarIcon: ({ focused }) => <TabGlyph name="clipboard-text-outline" focused={focused} /> }}
      />
      <Tab.Screen
        name="Cash Tally"
        component={CashHandoverTallyScreen}
        options={{ tabBarIcon: ({ focused }) => <TabGlyph name="calculator-variant" focused={focused} /> }}
      />
      <Tab.Screen
        name="Sync Queue"
        component={OfflineQueueScreen}
        options={{
          tabBarBadge: pendingSyncCount > 0 ? pendingSyncCount : undefined,
          tabBarIcon: ({ focused }) => <TabGlyph name="cloud-sync" focused={focused} />
        }}
      />
      <Tab.Screen
        name="Attendance"
        component={AttendanceScreen}
        options={{ tabBarIcon: ({ focused }) => <TabGlyph name="camera-account" focused={focused} /> }}
      />
    </Tab.Navigator>
  );
}

export default function AppNavigator() {
  const { user, loading, isSupervisor } = useAuth();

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
        ) : isSupervisor ? (
          <Stack.Screen name="AdminHome" component={AdminTabs} />
        ) : (
          <Stack.Screen name="AgentHome" component={AgentTabs} />
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  splash: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.bg },
  splashText: { marginTop: 10, fontSize: 13, fontWeight: '600', color: COLORS.slate500 },
  glyphBox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center'
  },
  glyphBoxActive: { backgroundColor: COLORS.primarySoft },
  glyphText: { fontSize: 10, fontWeight: '800', color: COLORS.slate500 },
  glyphTextActive: { color: COLORS.primary }
});
