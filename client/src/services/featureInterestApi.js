import axios from 'axios';
import { API_URL } from '../config/appConfig';
import { authHeader, adminHeader } from './authHeaders';

export async function getFeatureInterestStatus(featureKey) {
  const response = await axios.get(`${API_URL}/api/feature-interest/status/${featureKey}`, {
    headers: authHeader(),
  });
  return response.data;
}

export async function likeFeature(featureKey) {
  const response = await axios.post(
    `${API_URL}/api/feature-interest/${featureKey}/like`,
    {},
    { headers: authHeader() }
  );
  return response.data;
}

export async function getFeatureInterestAdminSummary() {
  const response = await axios.get(`${API_URL}/api/feature-interest/admin/summary`, {
    headers: adminHeader(),
  });
  return response.data;
}

export async function getFeatureInterestUsers(featureKey) {
  const response = await axios.get(`${API_URL}/api/feature-interest/admin/${featureKey}/users`, {
    headers: adminHeader(),
  });
  return response.data;
}

export async function registerScannerVisit(sessionId) {
  const response = await axios.post(
    `${API_URL}/api/feature-interest/scanner/visit`,
    { sessionId },
    {
      headers: authHeader(),
      timeout: 10000
    }
  );

  return response.data;
}