import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export class ReminderService {
  constructor(config) {
    this.config = config;
    this.reminderFile = join(__dirname, 'reminders.json');
    this.deliverFn = null;
  }

  setDeliveryFn(fn) {
    this.deliverFn = fn;
  }

  loadReminders() {
    if (!existsSync(this.reminderFile)) {
      return [];
    }
    try {
      const data = readFileSync(this.reminderFile, 'utf-8');
      return JSON.parse(data);
    } catch {
      return [];
    }
  }

  saveReminders(reminders) {
    writeFileSync(this.reminderFile, JSON.stringify(reminders, null, 2), 'utf-8');
  }

  generateId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  parseTime(timeStr, referenceDate = new Date()) {
    const now = referenceDate;
    const formatter = new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: 'Asia/Jakarta',
    });
    const nowParts = formatter.formatToParts(now);
    const getPart = (type) => parseInt(nowParts.find(p => p.type === type).value, 10);

    const nowWIB = new Date(Date.UTC(
      getPart('year'),
      getPart('month') - 1,
      getPart('day'),
      getPart('hour') - 7,
      getPart('minute'),
      getPart('second')
    ));

    let parts = timeStr.toLowerCase().trim();
    
    const commaIdx = parts.indexOf(',');
    if (commaIdx !== -1) {
      parts = parts.substring(0, commaIdx).trim();
    }

    if (parts.includes('in ') && parts.includes('minute')) {
      const match = parts.match(/in\s+(\d+)\s+minute(?:s)?/i);
      if (match) {
        const d = new Date(nowWIB);
        d.setMinutes(d.getMinutes() + parseInt(match[1]));
        return d;
      }
    }

    if (parts.includes('in ') && parts.includes('hour')) {
      const match = parts.match(/in\s+(\d+)\s+hour(?:s)?/i);
      if (match) {
        const d = new Date(nowWIB);
        d.setHours(d.getHours() + parseInt(match[1]));
        return d;
      }
    }

    const timeMatch = parts.match(/(\d{1,2}):(\d{2})(?::\d{2})?/);
    if (timeMatch) {
      const d = new Date(nowWIB);
      d.setHours(parseInt(timeMatch[1]), parseInt(timeMatch[2]), 0, 0);

      const isToday = parts.includes('today') || !parts.includes('tomorrow');
      const isTomorrow = parts.includes('tomorrow');

      if (isTomorrow || (d <= nowWIB && !isToday)) {
        d.setDate(d.getDate() + 1);
      }
      return d;
    }

    return null;
  }

  parseReminderText(text) {
    const trimmed = text.trim();

    const atMatch = trimmed.match(/^(?:remind me )?(?:to\s+)?(.+?)\s+(?:at|in)\s+(.+)$/i);
    if (atMatch) {
      return {
        message: atMatch[1].trim(),
        timeStr: atMatch[2].trim(),
      };
    }

    const inMatch = trimmed.match(/^(?:remind me )?(?:to\s+)?(.+?)\s+in\s+(\d+\s+minute(?:s)?|\d+\s+hour(?:s)?)/i);
    if (inMatch) {
      return {
        message: inMatch[1].trim(),
        timeStr: `in ${inMatch[2]}`,
      };
    }

    const remindMeMatch = trimmed.match(/^(?:remind me\s+)(?:to\s+)?(.+)$/i);
    if (remindMeMatch) {
      return {
        message: remindMeMatch[1].trim(),
        timeStr: 'in 30 minutes',
      };
    }

    return null;
  }

  addReminder(message, triggerTime) {
    const reminders = this.loadReminders();
    const reminder = {
      id: this.generateId(),
      message,
      triggerAt: triggerTime.toISOString(),
      createdAt: new Date().toISOString(),
      triggered: false,
    };
    reminders.push(reminder);
    reminders.sort((a, b) => new Date(a.triggerAt) - new Date(b.triggerAt));
    this.saveReminders(reminders);
    return reminder;
  }

  listReminders() {
    const reminders = this.loadReminders();
    return reminders.filter(r => !r.triggered).map(r => ({
      id: r.id,
      message: r.message,
      triggerAt: r.triggerAt,
      status: new Date(r.triggerAt) <= new Date() ? 'DUE' : 'SCHEDULED',
    }));
  }

  deleteReminder(id) {
    const reminders = this.loadReminders();
    const index = reminders.findIndex(r => r.id === id);
    if (index === -1) {
      return false;
    }
    reminders.splice(index, 1);
    this.saveReminders(reminders);
    return true;
  }

  markTriggered(id) {
    const reminders = this.loadReminders();
    const reminder = reminders.find(r => r.id === id);
    if (reminder) {
      reminder.triggered = true;
      this.saveReminders(reminders);
    }
  }

  checkDueReminders() {
    const now = new Date();
    const reminders = this.loadReminders();
    const due = [];

    for (const reminder of reminders) {
      if (reminder.triggered) continue;
      if (new Date(reminder.triggerAt) <= now) {
        due.push(reminder);
      }
    }

    return due;
  }

  async triggerReminder(reminder) {
    if (!this.deliverFn) {
      console.warn('[Reminder] No delivery function set');
      return;
    }

    try {
      await this.deliverFn(`🔔 *Reminder*\n\n${reminder.message}`);
      this.markTriggered(reminder.id);
      console.log(`[Reminder] Triggered: ${reminder.id} - ${reminder.message.slice(0, 50)}`);
    } catch (error) {
      console.error(`[Reminder] Failed to deliver ${reminder.id}:`, error.message);
    }
  }

  async checkAndTrigger() {
    const due = this.checkDueReminders();
    for (const reminder of due) {
      await this.triggerReminder(reminder);
    }
    return due.length;
  }
}