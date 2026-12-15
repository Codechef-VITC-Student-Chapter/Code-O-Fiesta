import { apiCall } from '@/lib/api';

export const leaderboardService = {
  getLeaderboard: async (): Promise<any> => {
    try {
      // Admin dashboard and /leaderboard page use this
      const data = await apiCall('/api/admin/leaderboard', { method: 'GET' });
      return data.map((team: any) => {
        const completedRoundsCount = Object.values(team.completionInfo || {}).filter(
          (status) => status === 'COMPLETED'
        ).length;

        const roundDetails = Object.keys(team.roundScores || {}).map((roundStr) => ({
          roundNumber: parseInt(roundStr, 10),
          score: team.roundScores[roundStr],
        }));

        return {
          rank: team.rank,
          teamId: team.teamId,
          name: team.teamName,
          status: team.status || 'ACTIVE',
          totalScore: team.totalScore,
          completedRoundsCount,
          roundDetails,
        };
      });
    } catch (e) {
      console.error('Failed to fetch leaderboard from API:', e);
      return [];
    }
  },
};
