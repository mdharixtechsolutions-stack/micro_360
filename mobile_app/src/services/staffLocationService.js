import { PermissionsAndroid, Platform } from 'react-native';
import Geolocation from '@react-native-community/geolocation';
import { apiFetch } from '../config/api';

export async function captureCurrentStaffCoordinates() {
  if (Platform.OS === 'android') {
    const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION, {
      title: 'Location Permission',
      message: 'Micro360 records field visit locations during active duty.',
      buttonPositive: 'Allow',
      buttonNegative: 'Deny'
    });
    if (permission !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('GPS permission denied.');
  }

  const pos = await new Promise((resolve, reject) => {
    Geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
  });
  return {
    latitude: pos.coords.latitude,
    longitude: pos.coords.longitude,
    timestamp: new Date(pos.timestamp || Date.now()).toISOString()
  };
}

export async function captureAndLogStaffLocation({ staffId, attendanceDate = '', actionTag = 'Location Ping', referenceType = '', referenceId = null } = {}) {
  const location = await captureCurrentStaffCoordinates();
  return apiFetch('/staff/location-log', {
    method: 'POST',
    body: JSON.stringify({
      staffId,
      ...location,
      attendanceDate,
      actionTag,
      referenceType,
      referenceId
    })
  });
}
