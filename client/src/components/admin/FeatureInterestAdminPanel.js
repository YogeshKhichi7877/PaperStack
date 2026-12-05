import React, { useEffect, useState } from 'react';
import {
  getFeatureInterestAdminSummary,
  getFeatureInterestUsers,
} from '../../services/featureInterestApi';
import '../FeatureBanners.css';

export default function FeatureInterestAdminPanel() {
  const [summary, setSummary] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let ignore = false;

    (async () => {
      try {
        const [summaryData, usersData] = await Promise.all([
          getFeatureInterestAdminSummary(),
          getFeatureInterestUsers('gate-pyq-practice'),
        ]);

        if (!ignore) {
          setSummary(summaryData?.summary || []);
          setUsers(usersData?.users || []);
        }
      } catch (error) {
        console.error('Failed to load admin feature interest panel', error);
      } finally {
        if (!ignore) setLoading(false);
      }
    })();

    return () => {
      ignore = true;
    };
  }, []);

  if (loading) return <div>Loading feature interest data...</div>;

  return (
    <section className="ps-feature-admin">
      <div className="ps-feature-admin__cards">
        {summary.map((item) => (
          <div className="ps-feature-admin__card" key={item.featureKey}>
            <h4>{item.featureName}</h4>
            <div className="ps-feature-admin__count">{item.likes}</div>
            <small>
              {item.latestAt
                ? `Latest interest: ${new Date(item.latestAt).toLocaleString()}`
                : 'No interest recorded yet'}
            </small>
          </div>
        ))}
      </div>

      <div>
        <h3>Users interested in GATE PYQ + Practice Mode</h3>
        <table className="ps-feature-admin__table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Interested At</th>
            </tr>
          </thead>
          <tbody>
            {users.length ? (
              users.map((user, index) => (
                <tr key={`${user.emailSnapshot}-${index}`}>
                  <td>{user.usernameSnapshot || '-'}</td>
                  <td>{user.emailSnapshot || '-'}</td>
                  <td>{new Date(user.createdAt).toLocaleString()}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan="3">No interest yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}