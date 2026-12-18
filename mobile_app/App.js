import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { AuthProvider, useAuth } from './src/context/AuthContext';
import { COLORS } from './src/utils/theme';

import LoginScreen from './src/screens/LoginScreen';
import AttendanceScreen from './src/screens/AttendanceScreen';
import AdminDashboardScreen from './src/screens/admin/AdminDashboardScreen';
import ApprovalScreen from './src/screens/admin/ApprovalScreen';
import AdminOperationsScreen from './src/screens/admin/AdminOperationsScreen';
import AdminReportsScreen from './src/screens/admin/AdminReportsScreen';
import AgentRouteScreen from './src/screens/agent/AgentRouteScreen';
import AgentCollectionScreen from './src/screens/agent/AgentCollectionScreen';
import SurveyEntryScreen from './src/screens/agent/SurveyEntryScreen';
import CashHandoverTallyScreen from './src/screens/agent/CashHandoverTallyScreen';
import OfflineQueueScreen from './src/screens/agent/OfflineQueueScreen';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

function TabBadge({ label, focused }) {
  return (
    <View style={[styles.glyphBox, focused && styles.glyphBoxActive]}>
      <Text style={[styles.glyphText, focused && styles.glyphTextActive]}>{label}</Text>
    </View>
  );
}

function AdminTabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: COLORS.primaryDark },
        headerTintColor: COLORS.white,
        tabBarActiveTintColor: COLORS.primary,
        tabBarInactiveTintColor: COLORS.slate500,
        tabBarLabelStyle: { fontSize: 10, fontWeight: '700' }
      }}
    >
      <Tab.Screen
        name="Dashboard"
        component={AdminDashboardScreen}
        options={{ tabBarIcon: ({ focused }) => <TabBadge label="DB" focused={focused} /> }}
      />
      <Tab.Screen
        name="Approvals"
        component={ApprovalScreen}
        options={{ tabBarIcon: ({ focused }) => <TabBadge label="AP" focused={focused} /> }}
      />
      <Tab.Screen
        name="Operations"
        component={AdminOperationsScreen}
        options={{ tabBarIcon: ({ focused }) => <TabBadge label="OP" focused={focused} /> }}
      />
      <Tab.Screen
        name="Reports"
        component={AdminReportsScreen}
        options={{ tabBarIcon: ({ focused }) => <TabBadge label="RP" focused={focused} /> }}
      />
      <Tab.Screen
        name="Attendance"
        component={AttendanceScreen}
        options={{ tabBarIcon: ({ focused }) => <TabBadge label="AT" focused={focused} /> }}
      />
    </Tab.Navigator>
  );
}

function AgentTabs() {
  const { pendingSyncCount } = useAuth();
  return (
    <Tab.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: COLORS.primaryDark },
        headerTintColor: COLORS.white,
        tabBarActiveTintColor: COLORS.primary,
        tabBarInactiveTintColor: COLORS.slate500,
        tabBarLabelStyle: { fontSize: 10, fontWeight: '700' }
      }}
    >
      <Tab.Screen
        name="Route"
        component={AgentRouteScreen}
        options={{ tabBarIcon: ({ focused }) => <TabBadge label="RT" focused={focused} /> }}
      />
      <Tab.Screen
        name="Spot Billing"
        component={AgentCollectionScreen}
        options={{ tabBarIcon: ({ focused }) => <TabBadge label="SB" focused={focused} /> }}
      />
      <Tab.Screen
        name="Survey"
        component={SurveyEntryScreen}
        options={{ tabBarIcon: ({ focused }) => <TabBadge label="SV" focused={focused} /> }}
      />
      <Tab.Screen
        name="Cash Tally"
        component={CashHandoverTallyScreen}
        options={{ tabBarIcon: ({ focused }) => <TabBadge label="CT" focused={focused} /> }}
      />
      <Tab.Screen
        name="Sync Queue"
        component={OfflineQueueScreen}
        options={{
          tabBarBadge: pendingSyncCount > 0 ? pendingSyncCount : undefined,
          tabBarIcon: ({ focused }) => <TabBadge label="SY" focused={focused} />
        }}
      />
      <Tab.Screen
        name="Attendance"
        component={AttendanceScreen}
        options={{ tabBarIcon: ({ focused }) => <TabBadge label="AT" focused={focused} /> }}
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
