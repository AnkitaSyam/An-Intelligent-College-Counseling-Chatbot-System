// Shared date, time, overlap, and status helpers for counseling appointments

export const DURATION_OPTIONS = [15, 30, 60];

export const getTodayDateStr = () => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
};

export const formatDateStr = (dateObj) => {
    const yyyy = dateObj.getFullYear();
    const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
    const dd = String(dateObj.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
};

export const parseLocalDate = (dateStr) => {
    if (!dateStr) return null;
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
    return new Date(parts[0], parts[1] - 1, parts[2]);
};

export const formatDisplayDate = (dateStr) => {
    const d = parseLocalDate(dateStr);
    if (!d) return dateStr || '—';
    return d.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
};

export const formatShortDate = (dateStr) => {
    const d = parseLocalDate(dateStr);
    if (!d) return dateStr || '—';
    return d.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
    });
};

export const formatWeekdayDate = (dateStr) => {
    const d = parseLocalDate(dateStr);
    if (!d) return dateStr || '—';
    return d.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
    });
};

export const timeToMinutes = (timeStr) => {
    if (!timeStr || typeof timeStr !== 'string') return null;
    const [h, m] = timeStr.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return h * 60 + m;
};

export const minutesToTime = (totalMinutes) => {
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

export const formatTime12h = (timeStr) => {
    if (!timeStr) return '';
    const mins = timeToMinutes(timeStr);
    if (mins === null) return timeStr;
    const hour24 = Math.floor(mins / 60);
    const minute = String(mins % 60).padStart(2, '0');
    const ampm = hour24 >= 12 ? 'PM' : 'AM';
    const hour12 = hour24 % 12 || 12;
    return `${String(hour12).padStart(2, '0')}:${minute} ${ampm}`;
};

export const getSlotStartTime = (slot) => slot?.startTime || slot?.time || '';

export const getSlotEndTime = (slot) => {
    if (slot?.endTime) return slot.endTime;
    const startMins = timeToMinutes(getSlotStartTime(slot));
    if (startMins === null) return '';
    const dur = Number(slot?.duration) || 30;
    return minutesToTime(startMins + dur);
};

export const getSlotDuration = (slot) => {
    if (slot?.duration) return Number(slot.duration);
    const startMins = timeToMinutes(getSlotStartTime(slot));
    const endMins = timeToMinutes(slot?.endTime);
    if (startMins !== null && endMins !== null && endMins > startMins) {
        return endMins - startMins;
    }
    return 30;
};

export const formatTimeRange = (startTime, endTime) => {
    if (!startTime) return '—';
    if (!endTime) return formatTime12h(startTime);
    return `${formatTime12h(startTime)} – ${formatTime12h(endTime)}`;
};

export const isSlotInPast = (dateStr, startTime) => {
    if (!dateStr) return false;
    const todayStr = getTodayDateStr();
    if (dateStr < todayStr) return true;
    if (dateStr > todayStr) return false;
    if (!startTime) return false;
    const startMins = timeToMinutes(startTime);
    if (startMins === null) return false;
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    return startMins <= nowMins;
};

export const doSlotsOverlap = (slotA, slotB) => {
    if (!slotA || !slotB) return false;
    if (slotA.date !== slotB.date) return false;
    const aStart = timeToMinutes(getSlotStartTime(slotA));
    const aEnd = timeToMinutes(getSlotEndTime(slotA));
    const bStart = timeToMinutes(getSlotStartTime(slotB));
    const bEnd = timeToMinutes(getSlotEndTime(slotB));
    if ([aStart, aEnd, bStart, bEnd].some(v => v === null)) return false;
    return aStart < bEnd && bStart < aEnd;
};

export const generateTimeSlots = (startTime, endTime, durationMinutes) => {
    const start = timeToMinutes(startTime);
    const end = timeToMinutes(endTime);
    const step = Number(durationMinutes);
    if (start === null || end === null || !step || step <= 0 || end <= start) {
        return [];
    }
    const result = [];
    for (let t = start; t + step <= end; t += step) {
        result.push({
            startTime: minutesToTime(t),
            endTime: minutesToTime(t + step),
            duration: step,
        });
    }
    return result;
};

export const getSlotStatus = (slot) => {
    if (!slot) return 'unavailable';
    const raw = slot.status;
    if (raw) return raw.toLowerCase();
    return slot.isBooked ? 'booked' : 'available';
};

export const isSlotAvailable = (slot) => {
    const status = getSlotStatus(slot);
    if (status !== 'available' || slot?.isBooked) return false;
    return !isSlotInPast(slot?.date, getSlotStartTime(slot));
};

export const getAppointmentStatusMeta = (status) => {
    const normalized = (status || 'pending').toLowerCase();
    switch (normalized) {
        case 'pending':
        case 'booked':
        case 'requested':
            return {
                key: 'pending',
                label: 'Pending',
                badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
                dotClass: 'bg-amber-500',
            };
        case 'approved':
        case 'confirmed':
            return {
                key: 'approved',
                label: 'Approved',
                badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                dotClass: 'bg-emerald-500',
            };
        case 'rejected':
            return {
                key: 'rejected',
                label: 'Rejected',
                badgeClass: 'bg-red-50 text-red-700 border-red-200',
                dotClass: 'bg-red-500',
            };
        case 'completed':
            return {
                key: 'completed',
                label: 'Completed',
                badgeClass: 'bg-stone-100 text-stone-700 border-stone-200',
                dotClass: 'bg-stone-500',
            };
        case 'cancelled':
            return {
                key: 'cancelled',
                label: 'Cancelled',
                badgeClass: 'bg-stone-100 text-stone-600 border-stone-200',
                dotClass: 'bg-stone-400',
            };
        default:
            return {
                key: normalized,
                label: normalized.charAt(0).toUpperCase() + normalized.slice(1),
                badgeClass: 'bg-stone-100 text-stone-700 border-stone-200',
                dotClass: 'bg-stone-400',
            };
    }
};

export const getFirestoreErrorMessage = (error, fallback = 'Something went wrong. Please try again.') => {
    if (!error) return fallback;
    if (error.code === 'permission-denied') {
        return 'Permission denied by Firestore security rules. Please verify your account session or contact your administrator.';
    }
    if (error.code === 'unauthenticated') {
        return 'Your session has expired. Please log out and log back in.';
    }
    if (error.code === 'unavailable') {
        return 'Database is temporarily unavailable. Please check your internet connection and retry.';
    }
    if (error.code === 'aborted' || error.code === 'failed-precondition') {
        return error.message || 'This slot was just updated by someone else. Please refresh and choose another time.';
    }
    return error.message || fallback;
};
