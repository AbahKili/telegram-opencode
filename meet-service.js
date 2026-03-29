import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import { loadToken } from './token-store.js';
import { readFileSync } from 'fs';

const OAUTH_CONFIG = JSON.parse(readFileSync('/root/abah-vault/skills/google-workspace/config/oauth.json', 'utf-8'));

async function getCalendarClient() {
  const token = loadToken();
  if (!token) {
    throw new Error('Google Workspace not authenticated. Run: node auth.js in skills/google-workspace');
  }
  const oauth2Client = new OAuth2Client(
    OAUTH_CONFIG.client_id,
    OAUTH_CONFIG.client_secret,
    OAUTH_CONFIG.redirect_uris[0]
  );
  oauth2Client.setCredentials(token);
  return google.calendar({ version: 'v3', auth: oauth2Client });
}

function parseIndonesianTime(jamStr) {
  const raw = jamStr.toLowerCase().trim();
  const isTomorrow = raw.includes('besok');
  
  const timeMatch = raw.match(/(\d{1,2}):?(\d{2})?\s*(pagi|siang|sore|malam)?/);
  if (!timeMatch) {
    const fallbackDate = new Date();
    fallbackDate.setHours(9, 0, 0, 0);
    return { dateStr: formatDateTime(fallbackDate) };
  }
  
  let hour = parseInt(timeMatch[1]);
  let minute = parseInt(timeMatch[2] || '0');
  const period = timeMatch[3] || null;
  
  if (period === 'pagi' && hour < 12) {
    hour = hour;
  } else if (period === 'siang' && hour < 12) {
    hour = hour === 12 ? 12 : hour + 12;
  } else if (period === 'sore' && hour < 12) {
    hour = hour === 12 ? 12 : hour + 12;
  } else if (period === 'malam') {
    if (hour <= 4) {
      hour = hour === 12 ? 0 : hour;
    } else {
      hour = hour === 12 ? 12 : hour + 12;
    }
  }
  
  const date = isTomorrow ? tomorrow() : today();
  date.setHours(hour, minute, 0, 0);
  
  return { dateStr: formatDateTime(date) };
}

function formatDateTime(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  const second = '00';
  return `${year}-${month}-${day}T${hour}:${minute}:${second}+07:00`;
}

function today() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function tomorrow() {
  const d = today();
  d.setDate(d.getDate() + 1);
  return d;
}

function parseMeetArgs(args) {
  const raw = args.join(' ');
  
  let title = raw
    .replace(/\d{1,2}:?(\d{2})?\s*(pagi|siang|sore|malam)?/gi, '')
    .replace(/besok/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  
  if (!title) title = 'Google Meet';
  
  const { dateStr } = parseIndonesianTime(raw);
  const endDate = new Date(dateStr);
  endDate.setHours(endDate.getHours() + 1);
  
  return {
    title,
    start: dateStr,
    end: formatDateTime(endDate),
  };
}

export function parseJamToTime(jamStr) {
  const { dateStr } = parseIndonesianTime(jamStr);
  const endDate = new Date(dateStr);
  endDate.setHours(endDate.getHours() + 1);
  return {
    start: dateStr,
    end: formatDateTime(endDate),
  };
}

export async function createMeetFromArgs(args) {
  const { title, start, end } = parseMeetArgs(args);
  
  const calendar = await getCalendarClient();
  
  const event = {
    summary: title,
    start: { dateTime: start, timeZone: 'Asia/Jakarta' },
    end: { dateTime: end, timeZone: 'Asia/Jakarta' },
    conferenceData: {
      createRequest: {
        requestId: `meet-${Date.now()}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' }
      }
    },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'email', minutes: 24 * 60 },
        { method: 'popup', minutes: 30 }
      ]
    }
  };
  
  const response = await calendar.events.insert({
    calendarId: 'primary',
    resource: event,
    conferenceDataVersion: 1,
    sendUpdates: 'all'
  });
  
  return {
    title: response.data.summary,
    start: response.data.start.dateTime,
    end: response.data.end.dateTime,
    meetLink: response.data.hangoutLink,
    htmlLink: response.data.htmlLink
  };
}

export async function createMeetFromJam(title, jamStr) {
  const { start, end } = parseJamToTime(jamStr);
  
  const calendar = await getCalendarClient();
  
  const event = {
    summary: title,
    start: { dateTime: start, timeZone: 'Asia/Jakarta' },
    end: { dateTime: end, timeZone: 'Asia/Jakarta' },
    conferenceData: {
      createRequest: {
        requestId: `meet-${Date.now()}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' }
      }
    },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'email', minutes: 24 * 60 },
        { method: 'popup', minutes: 30 }
      ]
    }
  };
  
  const response = await calendar.events.insert({
    calendarId: 'primary',
    resource: event,
    conferenceDataVersion: 1,
    sendUpdates: 'all'
  });
  
  return {
    title: response.data.summary,
    start: response.data.start.dateTime,
    end: response.data.end.dateTime,
    meetLink: response.data.hangoutLink,
    htmlLink: response.data.htmlLink
  };
}
