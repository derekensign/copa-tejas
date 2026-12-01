import axios from "axios";
import { DynamoDBClient, PutItemCommand } from "@aws-sdk/client-dynamodb";

// Initialize DynamoDB Client
const ddbClient = new DynamoDBClient({ region: "us-east-1" });

class Team {
  constructor(name, logo) {
    this.name = name;
    this.logo = logo;
    this.points = 0;
    this.goalsFor = 0;
    this.goalsAgainst = 0;
    this.goalDifference = 0;
    this.gamesPlayed = 0;
    this.directMatches = {}; // To keep track of direct encounter results
  }

  updateStats(goalsFor, goalsAgainst) {
    this.goalsFor += goalsFor;
    this.goalsAgainst += goalsAgainst;
    this.goalDifference = this.goalsFor - this.goalsAgainst;
    this.gamesPlayed += 1;
    if (goalsFor > goalsAgainst) {
      this.points += 3;
    } else if (goalsFor === goalsAgainst) {
      this.points += 1;
    }
  }

  updateDirectMatchStats(opponentName, goalsFor, goalsAgainst) {
    if (!this.directMatches[opponentName]) {
      this.directMatches[opponentName] = {
        goalsFor: 0,
        goalsAgainst: 0,
        points: 0,
        matches: [], // Array to hold individual match results
      };
    }
    let match = this.directMatches[opponentName];
    match.goalsFor += goalsFor;
    match.goalsAgainst += goalsAgainst;

    // Add the current match to the matches array
    match.matches.push({ goalsFor, goalsAgainst });

    // Calculate points and goal difference for this specific match
    let points = 0;
    if (goalsFor > goalsAgainst) {
      points = 3;
    } else if (goalsFor === goalsAgainst) {
      points = 1;
    }

    // Update the total points and goal difference based on this match
    match.points += points;
    match.goalDifference = match.goalsFor - match.goalsAgainst;
  }

  get pointsPerGame() {
    return this.gamesPlayed > 0
      ? (this.points / this.gamesPlayed).toFixed(2)
      : 0;
  }
}
async function getFixturesByBothTeams(teamOne, teamTwo) {
  const options = {
    method: "GET",
    url: "https://api-football-v1.p.rapidapi.com/v3/fixtures",
    params: { season: "2024", team: teamOne.toString() },
    headers: {
      "X-RapidAPI-Key": "4d39d1e4eamshae1a86e8500e6e0p153b21jsn59dc45327593",
      "X-RapidAPI-Host": "api-football-v1.p.rapidapi.com",
    },
  };

  try {
    const response = await axios.request(options);
    return response.data.response.filter(
      (fixture) =>
        fixture.teams.away.id === teamTwo || fixture.teams.home.id === teamTwo
    );
  } catch (error) {
    console.error(error);
  }
}

function simulateMatch(homeTeam, awayTeam, homeGoals, awayGoals, teams) {
  const homeTeamName = homeTeam.name === "Austin" ? "Austin FC" : homeTeam.name;
  const awayTeamName = awayTeam.name === "Austin" ? "Austin FC" : awayTeam.name;

  if (!teams[homeTeam.name])
    teams[homeTeam.name] = new Team(homeTeamName, homeTeam.logo);
  if (!teams[awayTeam.name])
    teams[awayTeam.name] = new Team(awayTeamName, awayTeam.logo);

  if (homeGoals !== null && awayGoals !== null) {
    teams[homeTeam.name].updateStats(homeGoals, awayGoals);
    teams[awayTeam.name].updateStats(awayGoals, homeGoals);
    teams[homeTeam.name].updateDirectMatchStats(
      awayTeam.name,
      homeGoals,
      awayGoals
    );
    teams[awayTeam.name].updateDirectMatchStats(
      homeTeam.name,
      awayGoals,
      homeGoals
    );
  }
}
async function putItem(team) {
  console.log("team", team);
  const params = {
    TableName: "Copa_Tejas_Table",
    Item: {
      TeamName: { S: team.name },
      Logo: { S: team.logo },
      Points: { N: team.points.toString() },
      GoalsFor: { N: team.goalsFor.toString() },
      GoalsAgainst: { N: team.goalsAgainst.toString() },
      GoalDifference: { N: team.goalDifference.toString() },
      GamesPlayed: { N: team.gamesPlayed.toString() },
      PointsPerGame: { N: team.pointsPerGame.toString() },
    },
  };

  try {
    await ddbClient.send(new PutItemCommand(params));
    console.log("Inserted item:", team.name);
  } catch (err) {
    console.error("Error inserting item for", team.name, ":", err);
  }
}

export const handler = async (event) => {
  const teamMatches = [
    { teamOne: 1600, teamTwo: 1597 },
    { teamOne: 16489, teamTwo: 1597 },
    { teamOne: 1600, teamTwo: 16489 },
  ];

  try {
    const allFixtures = await Promise.all(
      teamMatches.map((match) =>
        getFixturesByBothTeams(match.teamOne, match.teamTwo)
      )
    );

    const combinedFixtures = allFixtures.flat();
    let teams = {};

    combinedFixtures.forEach((match) => {
      console.log("home team", match.teams.home);

      simulateMatch(
        {
          name: match.teams.home.name,
          id: match.teams.home.id,
          logo: match.teams.home.logo,
        },
        {
          name: match.teams.away.name,
          id: match.teams.away.id,
          logo: match.teams.away.logo,
        },
        match.goals.home,
        match.goals.away,
        teams
      );
    });

    function sortTeams(teams) {
      return Object.values(teams).sort((a, b) => {
        const ppgA = a.gamesPlayed > 0 ? a.points / a.gamesPlayed : 0;
        const ppgB = b.gamesPlayed > 0 ? b.points / b.gamesPlayed : 0;

        // Sort by PPG in descending order
        if (ppgB !== ppgA) return ppgB - ppgA;

        // If PPG is the same, check points in direct matches
        const directA = a.directMatches[b.name] || {
          points: 0,
          goalDifference: 0,
          goalsFor: 0,
        };
        const directB = b.directMatches[a.name] || {
          points: 0,
          goalDifference: 0,
          goalsFor: 0,
        };
        if (directB.points !== directA.points)
          return directB.points - directA.points;

        // If direct match points are the same, check goal difference in direct matches
        if (directB.goalDifference !== directA.goalDifference)
          return directB.goalDifference - directA.goalDifference;

        // If goal difference in direct matches is the same, check goals for in direct matches
        if (directB.goalsFor !== directA.goalsFor)
          return directB.goalsFor - directA.goalsFor;

        // Next tiebreakers - overall goal difference and goals for
        if (b.goalDifference !== a.goalDifference)
          return b.goalDifference - a.goalDifference;
        return b.goalsFor - a.goalsFor;
      });
    }

    let sortedTeams = sortTeams(teams);

    // Process each team and insert into DynamoDB
    for (const team of Object.values(sortedTeams)) {
      await putItem(team);
    }

    const standings = sortedTeams.map((team) => ({
      name: team.name,
      logo: team.logo,
      points: team.points,
      goalsFor: team.goalsFor,
      goalsAgainst: team.goalsAgainst,
      goalDifference: team.goalDifference,
      gamesPlayed: team.gamesPlayed,
      pointsPerGame: team.pointsPerGame,
    }));

    return {
      statusCode: 200,
      body: JSON.stringify({ standings }),
    };
  } catch (error) {
    console.error("Error processing fixtures:", error);
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "Error processing fixtures" }),
    };
  }
};
