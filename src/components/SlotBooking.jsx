import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    CalendarDays,
    ChevronLeft,
    ChevronRight,
    Clock,
    CheckCircle2,
    AlertCircle,
    UserRound,
    Mail,
    FileText,
    MessageCircle,
    Loader2,
    XCircle,
    CalendarCheck2,
    CalendarX2,
    ChevronDown,
    ChevronUp,
    Send,
    Info,
    Check,
    Ban,
    Trash2
} from 'lucide-react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import {
    collection,
    doc,
    getDoc,
    onSnapshot,
    query,
    where,
    addDoc,
    setDoc,
    runTransaction,
    serverTimestamp
} from 'firebase/firestore';
import { db, auth } from '../firebaseConfig';
import {
    getTodayDateStr,
    formatDateStr,
    formatDisplayDate,
    formatShortDate,
    formatTimeRange,
    formatTime12h,
    getSlotStartTime,
    getSlotEndTime,
    getSlotDuration,
    getSlotStatus,
    isSlotInPast,
    isSlotAvailable,
    getAppointmentStatusMeta,
    getFirestoreErrorMessage
} from '../utils/appointmentUtils';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const APPOINTMENT_FILTERS = [
    { key: 'all', label: 'All' },
    { key: 'pending', label: 'Pending' },
    { key: 'approved', label: 'Approved' },
    { key: 'completed', label: 'Completed' },
    { key: 'rejected', label: 'Rejected' },
    { key: 'cancelled', label: 'Cancelled' }
];

const SlotBooking = () => {
    const navigate = useNavigate();
    const myAppointmentsRef = useRef(null);
    const step2Ref = useRef(null);

    // Auth & verified student profile (prevents stale counselor sessions from leaking into Student Portal)
    const [authUser, setAuthUser] = useState(null);
    const [authReady, setAuthReady] = useState(false);
    const [verifiedStudent, setVerifiedStudent] = useState(null);
    const [sessionIssue, setSessionIssue] = useState(null); // { message, role }
    const [counselorMap, setCounselorMap] = useState({});
    const [defaultCounselor, setDefaultCounselor] = useState(null);

    // Data
    const [allSlots, setAllSlots] = useState([]);
    const [appointments, setAppointments] = useState([]);
    const [loadingSlots, setLoadingSlots] = useState(true);
    const [loadingAppointments, setLoadingAppointments] = useState(true);

    // Calendar & booking state
    const todayStr = useMemo(() => getTodayDateStr(), []);
    const [viewDate, setViewDate] = useState(() => {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), 1);
    });
    const [selectedDate, setSelectedDate] = useState('');
    const [selectedSlotId, setSelectedSlotId] = useState('');
    const [reason, setReason] = useState('');
    const [notes, setNotes] = useState('');

    // Submission & UI feedback
    const [submitting, setSubmitting] = useState(false);
    const [bookingSuccess, setBookingSuccess] = useState(null);
    const [toast, setToast] = useState(null); // { type: 'success' | 'error', message }
    const [slotsError, setSlotsError] = useState('');
    const [appointmentsError, setAppointmentsError] = useState('');

    // My appointments controls
    const [activeFilter, setActiveFilter] = useState('all');
    const [cancelTarget, setCancelTarget] = useState(null);
    const [cancellingId, setCancellingId] = useState(null);

    // Optional custom slot request
    const [showCustomRequest, setShowCustomRequest] = useState(false);
    const [customRequest, setCustomRequest] = useState('');
    const [isSendingRequest, setIsSendingRequest] = useState(false);

    const activeUid = verifiedStudent?.uid || null;
    const studentName =
        verifiedStudent?.fullName ||
        verifiedStudent?.name ||
        (authUser && verifiedStudent ? authUser.displayName : '') ||
        verifiedStudent?.email ||
        'Student';
    const studentEmail = verifiedStudent?.email || (authUser && verifiedStudent ? authUser.email : '') || '';

    const handleSwitchToStudentLogin = async () => {
        try {
            await signOut(auth);
        } catch {
            // ignore
        }
        localStorage.removeItem('counseling_currentUser');
        navigate('/');
    };

    const showToast = (type, message) => {
        setToast({ type, message });
    };

    useEffect(() => {
        if (!toast) return;
        const timer = setTimeout(() => setToast(null), 5500);
        return () => clearTimeout(timer);
    }, [toast]);

    // Sync Firebase Auth state and verify the signed-in account is actually a student
    useEffect(() => {
        let cancelled = false;
        const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
            if (cancelled) return;
            setAuthUser(fbUser);

            if (!fbUser) {
                setVerifiedStudent(null);
                setSessionIssue({
                    role: null,
                    message: 'Your Firebase session has expired. Please sign in to the Student Portal again.'
                });
                setLoadingSlots(false);
                setLoadingAppointments(false);
                setAuthReady(true);
                return;
            }

            try {
                const userSnap = await getDoc(doc(db, 'users', fbUser.uid));
                if (cancelled) return;

                if (!userSnap.exists()) {
                    setVerifiedStudent(null);
                    setSessionIssue({
                        role: null,
                        message: 'Student profile not found in Firestore. Please sign in or register again.'
                    });
                    setLoadingSlots(false);
                    setLoadingAppointments(false);
                    setAuthReady(true);
                    return;
                }

                const userData = userSnap.data();
                if (userData.role !== 'student') {
                    // Prevents counselor/tutor auth sessions from overwriting the student name or querying as wrong role
                    setVerifiedStudent(null);
                    setSessionIssue({
                        role: userData.role || 'other',
                        message: `This browser is currently signed in to Firebase as a ${userData.role || 'non-student'} (${userData.fullName || userData.name || userData.email}). Please sign out and log in as a student to book or view appointments.`
                    });
                    setSlotsError('');
                    setAppointmentsError('');
                    setLoadingSlots(false);
                    setLoadingAppointments(false);
                    setAuthReady(true);
                    return;
                }

                const cleanProfile = { ...userData, uid: fbUser.uid };
                setVerifiedStudent(cleanProfile);
                setSessionIssue(null);
                setSlotsError('');
                setAppointmentsError('');
                try {
                    localStorage.setItem('counseling_currentUser', JSON.stringify(cleanProfile));
                } catch {
                    // ignore storage quota errors
                }
            } catch (err) {
                if (cancelled) return;
                console.error('Error verifying student session:', err);
                setVerifiedStudent(null);
                setSessionIssue({
                    role: null,
                    message: getFirestoreErrorMessage(err, 'Unable to verify your student session.')
                });
                setLoadingSlots(false);
                setLoadingAppointments(false);
            } finally {
                if (!cancelled) setAuthReady(true);
            }
        });

        return () => {
            cancelled = true;
            unsubAuth();
        };
    }, []);

    // Load counselor profiles (strictly role === 'counselor') to display real counselor names
    useEffect(() => {
        if (!authReady || !activeUid) return;
        const q = query(collection(db, 'users'), where('role', '==', 'counselor'));
        const unsub = onSnapshot(
            q,
            (snapshot) => {
                const cMap = {};
                let firstCounselor = null;
                snapshot.docs.forEach((d) => {
                    const data = d.data();
                    const cInfo = {
                        uid: d.id,
                        name: data.fullName || data.name || data.email || 'College Counselor',
                        email: data.email || ''
                    };
                    cMap[d.id] = cInfo;
                    if (!firstCounselor) firstCounselor = cInfo;
                });
                setCounselorMap(cMap);
                setDefaultCounselor(firstCounselor);
            },
            () => {
                // Non-fatal: fallback to slot counselorName or 'College Counselor'
            }
        );
        return () => unsub();
    }, [authReady, activeUid]);

    // Real-time listener for counselor slots (runs only after student auth is verified)
    useEffect(() => {
        if (!authReady || !activeUid) return;
        setLoadingSlots(true);
        setSlotsError('');

        const unsub = onSnapshot(
            collection(db, 'counselorSlots'),
            (snapshot) => {
                const rows = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
                rows.sort((a, b) => {
                    if ((a.date || '') !== (b.date || '')) return (a.date || '').localeCompare(b.date || '');
                    return getSlotStartTime(a).localeCompare(getSlotStartTime(b));
                });
                setAllSlots(rows);
                setSlotsError('');
                setLoadingSlots(false);
            },
            (err) => {
                console.error('Error loading counselorSlots:', err);
                setSlotsError(getFirestoreErrorMessage(err, 'Unable to load available time slots.'));
                setLoadingSlots(false);
            }
        );

        return () => unsub();
    }, [authReady, activeUid]);

    // Real-time listener for student's own appointments (strictly scoped to verified student UID)
    useEffect(() => {
        if (!authReady || !activeUid) return;
        setLoadingAppointments(true);
        setAppointmentsError('');

        const q = query(
            collection(db, 'appointments'),
            where('studentId', '==', activeUid)
        );

        const unsub = onSnapshot(
            q,
            (snapshot) => {
                const rows = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
                rows.sort((a, b) => {
                    const dateCmp = (b.date || '').localeCompare(a.date || '');
                    if (dateCmp !== 0) return dateCmp;
                    return getSlotStartTime(b).localeCompare(getSlotStartTime(a));
                });
                setAppointments(rows);
                setAppointmentsError('');
                setLoadingAppointments(false);
            },
            (err) => {
                console.error('Error loading appointments:', err);
                setAppointmentsError(getFirestoreErrorMessage(err, 'Unable to load your appointments.'));
                setLoadingAppointments(false);
            }
        );

        return () => unsub();
    }, [authReady, activeUid]);

    // Resolve counselor display name for a slot or appointment
    const resolveCounselor = useCallback((record) => {
        const cid = record?.counselorId || record?.counselorUid || defaultCounselor?.uid || null;
        const mapped = cid ? counselorMap[cid] : null;
        return {
            uid: cid,
            name: record?.counselorName || mapped?.name || defaultCounselor?.name || 'College Counselor',
            email: record?.counselorEmail || mapped?.email || defaultCounselor?.email || ''
        };
    }, [counselorMap, defaultCounselor]);

    // Map available count and total count per date (for today & future dates)
    const availabilityByDate = useMemo(() => {
        const map = {};
        allSlots.forEach((slot) => {
            if (!slot.date || slot.date < todayStr) return;
            if (!map[slot.date]) {
                map[slot.date] = { available: 0, total: 0, booked: 0 };
            }
            map[slot.date].total += 1;
            if (isSlotAvailable(slot)) {
                map[slot.date].available += 1;
            } else if (slot.isBooked || getSlotStatus(slot) === 'booked' || getSlotStatus(slot) === 'confirmed') {
                map[slot.date].booked += 1;
            }
        });
        return map;
    }, [allSlots, todayStr]);

    // Auto-select first available date once slots load (if none selected)
    useEffect(() => {
        if (selectedDate || loadingSlots) return;
        const upcomingDates = Object.keys(availabilityByDate)
            .filter((d) => availabilityByDate[d].available > 0)
            .sort();
        if (upcomingDates.length > 0) {
            const first = upcomingDates[0];
            setSelectedDate(first);
            const [y, m] = first.split('-').map(Number);
            setViewDate(new Date(y, m - 1, 1));
        }
    }, [availabilityByDate, loadingSlots, selectedDate]);

    // Slots for the selected date
    const slotsForSelectedDate = useMemo(() => {
        if (!selectedDate) return [];
        return allSlots
            .filter((s) => s.date === selectedDate)
            .sort((a, b) => getSlotStartTime(a).localeCompare(getSlotStartTime(b)));
    }, [allSlots, selectedDate]);

    const selectedSlot = useMemo(
        () => allSlots.find((s) => s.id === selectedSlotId) || null,
        [allSlots, selectedSlotId]
    );

    // Clear selected slot if it becomes unavailable (e.g., another student booked it live)
    useEffect(() => {
        if (!selectedSlotId) return;
        if (!selectedSlot || !isSlotAvailable(selectedSlot)) {
            if (!submitting && !bookingSuccess) {
                setSelectedSlotId('');
                showToast('error', 'The slot you selected is no longer available. Please choose another time.');
            }
        }
    }, [selectedSlot, selectedSlotId, submitting, bookingSuccess]);

    // Merge appointments with any legacy counselorSlots booked by this student without an appointment record
    const combinedAppointments = useMemo(() => {
        const linkedSlotIds = new Set(appointments.map((a) => a.slotId).filter(Boolean));
        const legacyItems = allSlots
            .filter((s) => s.bookedByUid === activeUid && !linkedSlotIds.has(s.id))
            .map((s) => {
                const rawStatus = getSlotStatus(s);
                const mappedStatus =
                    rawStatus === 'confirmed'
                        ? 'approved'
                        : rawStatus === 'booked'
                            ? 'pending'
                            : rawStatus;
                const c = resolveCounselor(s);
                return {
                    id: `legacy_${s.id}`,
                    slotId: s.id,
                    isLegacySlot: true,
                    studentId: activeUid,
                    studentName: s.bookedBy || studentName,
                    studentEmail: s.bookedByEmail || studentEmail,
                    counselorId: c.uid,
                    counselorName: c.name,
                    counselorEmail: c.email,
                    date: s.date,
                    startTime: getSlotStartTime(s),
                    endTime: getSlotEndTime(s),
                    duration: getSlotDuration(s),
                    reason: s.reason || 'Counseling Session',
                    notes: s.notes || '',
                    status: mappedStatus,
                    remark: s.remark || '',
                    createdAt: s.updatedAt || s.createdAt || null
                };
            });

        return [...appointments, ...legacyItems].sort((a, b) => {
            const dateCmp = (b.date || '').localeCompare(a.date || '');
            if (dateCmp !== 0) return dateCmp;
            return (b.startTime || '').localeCompare(a.startTime || '');
        });
    }, [appointments, allSlots, activeUid, studentName, studentEmail, resolveCounselor]);

    const filteredAppointments = useMemo(() => {
        if (activeFilter === 'all') return combinedAppointments;
        return combinedAppointments.filter(
            (appt) => getAppointmentStatusMeta(appt.status).key === activeFilter
        );
    }, [combinedAppointments, activeFilter]);

    const filterCounts = useMemo(() => {
        const counts = { all: combinedAppointments.length, pending: 0, approved: 0, completed: 0, rejected: 0, cancelled: 0 };
        combinedAppointments.forEach((appt) => {
            const key = getAppointmentStatusMeta(appt.status).key;
            if (counts[key] !== undefined) counts[key] += 1;
        });
        return counts;
    }, [combinedAppointments]);

    // Calendar grid generation
    const calendarDays = useMemo(() => {
        const year = viewDate.getFullYear();
        const month = viewDate.getMonth();
        const firstDay = new Date(year, month, 1);
        const startOffset = firstDay.getDay();
        const daysInMonth = new Date(year, month + 1, 0).getDate();

        const cells = [];
        for (let i = 0; i < startOffset; i += 1) {
            cells.push(null);
        }
        for (let d = 1; d <= daysInMonth; d += 1) {
            const dateObj = new Date(year, month, d);
            const dateStr = formatDateStr(dateObj);
            const info = availabilityByDate[dateStr] || { available: 0, total: 0, booked: 0 };
            cells.push({
                day: d,
                dateStr,
                isPast: dateStr < todayStr,
                isToday: dateStr === todayStr,
                availableCount: info.available,
                totalCount: info.total
            });
        }
        return cells;
    }, [viewDate, availabilityByDate, todayStr]);

    const isPrevMonthDisabled = useMemo(() => {
        const now = new Date();
        return (
            viewDate.getFullYear() < now.getFullYear() ||
            (viewDate.getFullYear() === now.getFullYear() && viewDate.getMonth() <= now.getMonth())
        );
    }, [viewDate]);

    const currentStep = bookingSuccess
        ? 4
        : !selectedDate
            ? 1
            : !selectedSlot
                ? 2
                : !reason.trim()
                    ? 3
                    : 4;

    const canConfirm =
        Boolean(activeUid) &&
        Boolean(selectedDate) &&
        Boolean(selectedSlot) &&
        isSlotAvailable(selectedSlot) &&
        reason.trim().length > 0 &&
        !submitting;

    const handleSelectDate = (cell) => {
        if (!cell || cell.isPast || cell.availableCount === 0) return;
        setSelectedDate(cell.dateStr);
        setSelectedSlotId('');
        setBookingSuccess(null);
        if (window.innerWidth < 1024 && step2Ref.current) {
            step2Ref.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    };

    const handleSelectSlot = (slot) => {
        if (!isSlotAvailable(slot)) return;
        setSelectedSlotId(slot.id);
        setBookingSuccess(null);
    };

    const handleConfirmBooking = async () => {
        if (!activeUid) {
            showToast('error', 'Please sign in again to book an appointment.');
            return;
        }
        if (!selectedSlot || !selectedDate) {
            showToast('error', 'Please select an available date and time slot.');
            return;
        }
        if (!reason.trim()) {
            showToast('error', 'Please enter a reason for counseling before confirming.');
            return;
        }
        if (isSlotInPast(selectedSlot.date, getSlotStartTime(selectedSlot))) {
            showToast('error', 'This time slot has already passed. Please choose an upcoming time.');
            setSelectedSlotId('');
            return;
        }

        setSubmitting(true);
        const trimmedReason = reason.trim();
        const trimmedNotes = notes.trim();
        const slotStart = getSlotStartTime(selectedSlot);
        const slotEnd = getSlotEndTime(selectedSlot);
        const duration = getSlotDuration(selectedSlot);
        const counselor = resolveCounselor(selectedSlot);

        try {
            const slotRef = doc(db, 'counselorSlots', selectedSlot.id);
            const appointmentRef = doc(collection(db, 'appointments'));

            // Atomic transaction prevents two students from booking the same slot simultaneously
            await runTransaction(db, async (tx) => {
                const slotSnap = await tx.get(slotRef);
                if (!slotSnap.exists()) {
                    throw new Error('This slot is no longer available.');
                }
                const liveData = slotSnap.data();
                const liveStatus = getSlotStatus(liveData);
                if (liveData.isBooked || liveStatus !== 'available') {
                    throw new Error('This slot was just booked by another student. Please select a different time.');
                }
                if (isSlotInPast(liveData.date, getSlotStartTime(liveData))) {
                    throw new Error('This slot has already passed. Please select a future time.');
                }

                tx.update(slotRef, {
                    isBooked: true,
                    status: 'booked',
                    bookedBy: studentName,
                    bookedByEmail: studentEmail,
                    bookedByUid: activeUid,
                    appointmentId: appointmentRef.id,
                    reason: trimmedReason,
                    notes: trimmedNotes,
                    updatedAt: serverTimestamp()
                });

                tx.set(appointmentRef, {
                    slotId: selectedSlot.id,
                    studentId: activeUid,
                    studentName,
                    studentEmail,
                    counselorId: counselor.uid || null,
                    counselorName: counselor.name,
                    counselorEmail: counselor.email || '',
                    date: liveData.date,
                    startTime: slotStart,
                    endTime: slotEnd,
                    duration,
                    reason: trimmedReason,
                    notes: trimmedNotes,
                    status: 'pending',
                    remark: '',
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp()
                });
            });

            // Sync with counselor chat & notifications (non-blocking if chat doc update fails)
            await Promise.allSettled([
                setDoc(
                    doc(db, 'counselorChats', activeUid),
                    {
                        studentId: activeUid,
                        studentEmail,
                        requestedSlot: {
                            date: selectedSlot.date,
                            time: slotStart,
                            endTime: slotEnd,
                            slotId: selectedSlot.id,
                            appointmentId: appointmentRef.id
                        },
                        slotStatus: 'requested'
                    },
                    { merge: true }
                ),
                addDoc(collection(db, 'counselorNotifications'), {
                    text: `${studentName} requested a counseling session on ${formatShortDate(selectedSlot.date)} at ${formatTime12h(slotStart)}.`,
                    type: 'slot',
                    studentEmail,
                    studentUid: activeUid,
                    slotId: selectedSlot.id,
                    appointmentId: appointmentRef.id,
                    read: false,
                    createdAt: serverTimestamp()
                }),
                addDoc(collection(db, 'counselorChats', activeUid, 'messages'), {
                    text: `Appointment requested for ${formatDisplayDate(selectedSlot.date)} (${formatTimeRange(slotStart, slotEnd)}). Reason: ${trimmedReason}. Waiting for counselor approval.`,
                    sender: 'system',
                    createdAt: serverTimestamp()
                })
            ]);

            setBookingSuccess({
                appointmentId: appointmentRef.id,
                counselorName: counselor.name,
                studentName,
                studentEmail,
                date: selectedSlot.date,
                startTime: slotStart,
                endTime: slotEnd,
                duration,
                reason: trimmedReason,
                notes: trimmedNotes
            });
            setSelectedSlotId('');
            setReason('');
            setNotes('');
            showToast('success', 'Your counseling appointment request has been submitted successfully!');
        } catch (err) {
            console.error('Booking failed:', err);
            showToast('error', getFirestoreErrorMessage(err, 'Could not complete your booking. Please try again.'));
        } finally {
            setSubmitting(false);
        }
    };

    const handleCancelAppointment = async (appt) => {
        if (!appt || !activeUid) return;
        const meta = getAppointmentStatusMeta(appt.status);
        if (meta.key !== 'pending') {
            showToast('error', 'Only pending appointments can be cancelled.');
            setCancelTarget(null);
            return;
        }

        setCancellingId(appt.id);
        try {
            if (appt.isLegacySlot) {
                const slotRef = doc(db, 'counselorSlots', appt.slotId);
                await runTransaction(db, async (tx) => {
                    const snap = await tx.get(slotRef);
                    if (!snap.exists()) throw new Error('Slot not found.');
                    const data = snap.data();
                    if (data.bookedByUid !== activeUid || getSlotStatus(data) !== 'booked') {
                        throw new Error('This appointment can no longer be cancelled.');
                    }
                    tx.update(slotRef, {
                        isBooked: false,
                        status: 'available',
                        bookedBy: null,
                        bookedByEmail: null,
                        bookedByUid: null,
                        appointmentId: null,
                        reason: '',
                        notes: '',
                        updatedAt: serverTimestamp()
                    });
                });
            } else {
                const apptRef = doc(db, 'appointments', appt.id);
                const slotRef = appt.slotId ? doc(db, 'counselorSlots', appt.slotId) : null;

                await runTransaction(db, async (tx) => {
                    const apptSnap = await tx.get(apptRef);
                    if (!apptSnap.exists()) throw new Error('Appointment record not found.');
                    const apptData = apptSnap.data();
                    if (apptData.studentId !== activeUid) {
                        throw new Error('You can only cancel your own appointments.');
                    }
                    if (getAppointmentStatusMeta(apptData.status).key !== 'pending') {
                        throw new Error('Only pending appointments can be cancelled.');
                    }

                    let slotSnap = null;
                    if (slotRef) {
                        slotSnap = await tx.get(slotRef);
                    }

                    tx.update(apptRef, {
                        status: 'cancelled',
                        updatedAt: serverTimestamp()
                    });

                    if (slotSnap && slotSnap.exists()) {
                        const slotData = slotSnap.data();
                        if (
                            slotData.bookedByUid === activeUid &&
                            getSlotStatus(slotData) === 'booked'
                        ) {
                            tx.update(slotRef, {
                                isBooked: false,
                                status: 'available',
                                bookedBy: null,
                                bookedByEmail: null,
                                bookedByUid: null,
                                appointmentId: null,
                                reason: '',
                                notes: '',
                                updatedAt: serverTimestamp()
                            });
                        }
                    }
                });
            }

            await Promise.allSettled([
                setDoc(
                    doc(db, 'counselorChats', activeUid),
                    {
                        slotStatus: 'cancelled',
                        requestedSlot: null
                    },
                    { merge: true }
                ),
                addDoc(collection(db, 'counselorNotifications'), {
                    text: `${studentName} cancelled their pending appointment for ${formatShortDate(appt.date)} at ${formatTime12h(appt.startTime)}.`,
                    type: 'update',
                    studentEmail,
                    studentUid: activeUid,
                    slotId: appt.slotId || null,
                    read: false,
                    createdAt: serverTimestamp()
                })
            ]);

            showToast('success', 'Appointment cancelled and time slot released.');
            setCancelTarget(null);
        } catch (err) {
            console.error('Cancel failed:', err);
            showToast('error', getFirestoreErrorMessage(err, 'Failed to cancel appointment.'));
        } finally {
            setCancellingId(null);
        }
    };

    const handleSendCustomRequest = async (e) => {
        e.preventDefault();
        if (!customRequest.trim() || !activeUid) return;

        setIsSendingRequest(true);
        const text = customRequest.trim();
        try {
            await addDoc(collection(db, 'counselorNotifications'), {
                text: `${studentName} (${studentEmail}) requested a custom slot: "${text}"`,
                type: 'custom_slot_request',
                studentEmail,
                studentUid: activeUid,
                read: false,
                createdAt: serverTimestamp()
            });

            await setDoc(
                doc(db, 'counselorChats', activeUid),
                {
                    studentId: activeUid,
                    studentEmail,
                    lastSenderRole: 'student',
                    lastMessage: `[Custom Slot Request]: ${text}`,
                    lastMessageAt: serverTimestamp(),
                    hasUnreadMessagesFromStudent: true
                },
                { merge: true }
            );

            await addDoc(collection(db, 'counselorChats', activeUid, 'messages'), {
                text: `[Custom Slot Request]: ${text}`,
                sender: 'student',
                senderEmail: studentEmail,
                createdAt: serverTimestamp()
            });

            setCustomRequest('');
            setShowCustomRequest(false);
            showToast('success', 'Your custom time request has been sent to the counselor.');
        } catch (err) {
            console.error('Custom request error:', err);
            showToast('error', getFirestoreErrorMessage(err, 'Could not send custom slot request.'));
        } finally {
            setIsSendingRequest(false);
        }
    };

    const steps = [
        { num: 1, title: 'Select Date', done: Boolean(selectedDate) },
        { num: 2, title: 'Select Time', done: Boolean(selectedSlot) || Boolean(bookingSuccess) },
        { num: 3, title: 'Appointment Details', done: (Boolean(selectedSlot) && reason.trim().length > 0) || Boolean(bookingSuccess) },
        { num: 4, title: 'Confirm Booking', done: Boolean(bookingSuccess) }
    ];

    const totalUpcomingAvailable = useMemo(
        () => Object.values(availabilityByDate).reduce((sum, d) => sum + d.available, 0),
        [availabilityByDate]
    );

    const previewCounselor = selectedSlot ? resolveCounselor(selectedSlot) : defaultCounselor || { name: 'College Counselor' };

    return (
        <div className="space-y-8">
            {/* Toast Notification */}
            {toast && (
                <div
                    role="status"
                    className={`fixed bottom-6 right-6 z-50 max-w-md flex items-start gap-3 px-4 py-3.5 rounded-2xl shadow-xl border transition-all ${
                        toast.type === 'success'
                            ? 'bg-[#2E3016] text-white border-[#41431B]'
                            : 'bg-red-50 text-red-800 border-red-200'
                    }`}
                >
                    {toast.type === 'success' ? (
                        <CheckCircle2 size={20} className="text-[#AEB784] flex-shrink-0 mt-0.5" />
                    ) : (
                        <AlertCircle size={20} className="text-red-500 flex-shrink-0 mt-0.5" />
                    )}
                    <p className="text-sm font-medium leading-snug">{toast.message}</p>
                    <button
                        type="button"
                        onClick={() => setToast(null)}
                        className="ml-2 opacity-70 hover:opacity-100"
                        aria-label="Dismiss notification"
                    >
                        <XCircle size={16} />
                    </button>
                </div>
            )}

            {/* Step Progress Indicator */}
            <div className="bg-white rounded-2xl border border-[#E6E2D3] shadow-sm px-4 py-4 sm:px-6">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                    {steps.map((step) => {
                        const isActive = currentStep === step.num && !bookingSuccess;
                        const isComplete = step.done;
                        return (
                            <div
                                key={step.num}
                                className={`flex items-center gap-3 p-2 rounded-xl transition-colors ${
                                    isActive ? 'bg-[#F4F5EE]' : ''
                                }`}
                            >
                                <div
                                    className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 transition-colors ${
                                        isComplete
                                            ? 'bg-[#6B7E52] text-white'
                                            : isActive
                                                ? 'bg-[#41431B] text-white shadow-sm'
                                                : 'bg-[#F0EDE2] text-[#7D7F70]'
                                    }`}
                                >
                                    {isComplete ? <Check size={15} /> : step.num}
                                </div>
                                <div className="min-w-0">
                                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#888A78]">
                                        Step {step.num}
                                    </p>
                                    <p
                                        className={`text-sm font-semibold truncate ${
                                            isActive || isComplete ? 'text-[#2E3016]' : 'text-[#888A78]'
                                        }`}
                                    >
                                        {step.title}
                                    </p>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* Session Mismatch / Re-login Banner */}
            {sessionIssue && (
                <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                        <AlertCircle size={20} className="flex-shrink-0 mt-0.5 text-amber-600" />
                        <div className="text-sm">
                            <p className="font-semibold">Student session needs verification</p>
                            <p className="mt-0.5 text-amber-800">{sessionIssue.message}</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleSwitchToStudentLogin}
                        className="px-4 py-2 rounded-xl bg-[#41431B] text-white text-xs font-semibold hover:bg-[#525524] transition-colors whitespace-nowrap self-start sm:self-auto"
                    >
                        Log In as Student
                    </button>
                </div>
            )}

            {/* Error Banner */}
            {slotsError && (
                <div className="bg-red-50 border border-red-200 text-red-800 rounded-2xl p-4 flex items-start gap-3">
                    <AlertCircle size={20} className="flex-shrink-0 mt-0.5 text-red-600" />
                    <div className="text-sm">
                        <p className="font-semibold">Unable to load counselor availability</p>
                        <p className="mt-0.5 text-red-700">{slotsError}</p>
                    </div>
                </div>
            )}

            {/* Booking Success State */}
            {bookingSuccess ? (
                <div className="bg-white rounded-3xl border border-[#DCE0CE] shadow-md p-6 sm:p-10 text-center">
                    <div className="w-16 h-16 rounded-full bg-[#E9EFE1] text-[#4A6132] flex items-center justify-center mx-auto mb-5">
                        <CalendarCheck2 size={32} />
                    </div>
                    <h2 className="text-2xl font-bold text-[#2E3016]">
                        Your counseling appointment request has been submitted successfully!
                    </h2>
                    <p className="text-[#666858] mt-2 text-sm sm:text-base max-w-lg mx-auto">
                        Your counselor will review your request shortly. You can track approval updates in the My Appointments section below.
                    </p>

                    <div className="max-w-lg mx-auto mt-6 bg-[#FAF8F2] border border-[#E6E2D3] rounded-2xl p-5 text-left space-y-3">
                        <div className="flex justify-between text-sm gap-4">
                            <span className="text-[#787A6B]">Counselor</span>
                            <span className="font-semibold text-[#2E3016] text-right">{bookingSuccess.counselorName}</span>
                        </div>
                        <div className="flex justify-between text-sm gap-4">
                            <span className="text-[#787A6B]">Date</span>
                            <span className="font-semibold text-[#2E3016] text-right">{formatDisplayDate(bookingSuccess.date)}</span>
                        </div>
                        <div className="flex justify-between text-sm gap-4">
                            <span className="text-[#787A6B]">Time</span>
                            <span className="font-semibold text-[#2E3016] text-right">
                                {formatTimeRange(bookingSuccess.startTime, bookingSuccess.endTime)} ({bookingSuccess.duration} min)
                            </span>
                        </div>
                        <div className="flex justify-between text-sm gap-4 pt-2 border-t border-[#EAE6D8]">
                            <span className="text-[#787A6B]">Status</span>
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                                Pending Approval
                            </span>
                        </div>
                        <div className="pt-2 border-t border-[#EAE6D8] text-sm">
                            <span className="text-[#787A6B] block mb-1">Reason</span>
                            <p className="text-[#2E3016] font-medium">{bookingSuccess.reason}</p>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-3 mt-7">
                        <button
                            type="button"
                            onClick={() => myAppointmentsRef.current?.scrollIntoView({ behavior: 'smooth' })}
                            className="px-6 py-2.5 rounded-xl bg-[#41431B] text-white font-semibold text-sm hover:bg-[#525524] transition-colors shadow-sm"
                        >
                            View My Appointments
                        </button>
                        <button
                            type="button"
                            onClick={() => setBookingSuccess(null)}
                            className="px-6 py-2.5 rounded-xl bg-[#F4F5EE] text-[#41431B] font-semibold text-sm hover:bg-[#E7EBD9] transition-colors border border-[#D9DFC8]"
                        >
                            Book Another Session
                        </button>
                        <button
                            type="button"
                            onClick={() => navigate('/chat-counselor')}
                            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-white text-[#41431B] font-semibold text-sm border border-[#D8D3C2] hover:bg-[#FAF8F2] transition-colors"
                        >
                            <MessageCircle size={16} />
                            Chat with Counselor
                        </button>
                    </div>
                </div>
            ) : (
                /* Main 2-Column Booking Flow */
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* Left Column: Step 1 (Calendar) & Step 2 (Time Slots) */}
                    <div className="lg:col-span-7 space-y-6">
                        {/* STEP 1 — Select Date */}
                        <section className="bg-white rounded-3xl border border-[#E6E2D3] shadow-sm p-5 sm:p-6">
                            <div className="flex items-start justify-between gap-4 mb-5">
                                <div>
                                    <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#6B7048]">
                                        Step 1
                                    </span>
                                    <h2 className="text-xl font-bold text-[#2E3016] mt-0.5 flex items-center gap-2">
                                        <CalendarDays size={20} className="text-[#41431B]" />
                                        Select Date
                                    </h2>
                                </div>

                                <div className="flex items-center gap-1.5 bg-[#F7F5EE] rounded-xl p-1 border border-[#E6E2D3]">
                                    <button
                                        type="button"
                                        disabled={isPrevMonthDisabled}
                                        onClick={() =>
                                            setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1))
                                        }
                                        className="p-1.5 rounded-lg hover:bg-white text-[#41431B] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                                        aria-label="Previous month"
                                    >
                                        <ChevronLeft size={18} />
                                    </button>
                                    <span className="text-sm font-semibold text-[#2E3016] min-w-[120px] text-center">
                                        {viewDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1))
                                        }
                                        className="p-1.5 rounded-lg hover:bg-white text-[#41431B] transition-colors"
                                        aria-label="Next month"
                                    >
                                        <ChevronRight size={18} />
                                    </button>
                                </div>
                            </div>

                            {loadingSlots ? (
                                <div className="py-14 flex flex-col items-center justify-center text-[#787A6B]">
                                    <Loader2 size={28} className="animate-spin text-[#6B7E52] mb-2" />
                                    <p className="text-sm font-medium">Fetching counselor availability…</p>
                                </div>
                            ) : (
                                <>
                                    <div className="grid grid-cols-7 gap-1.5 mb-2">
                                        {WEEKDAYS.map((day) => (
                                            <div
                                                key={day}
                                                className="text-center text-[11px] font-bold uppercase tracking-wider text-[#888A78] py-1.5"
                                            >
                                                {day}
                                            </div>
                                        ))}
                                    </div>

                                    <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                                        {calendarDays.map((cell, idx) => {
                                            if (!cell) {
                                                return <div key={`empty-${idx}`} className="aspect-square" />;
                                            }
                                            const isSelected = cell.dateStr === selectedDate;
                                            const hasAvailable = !cell.isPast && cell.availableCount > 0;
                                            const isDisabled = cell.isPast || !hasAvailable;

                                            let cellClass =
                                                'relative aspect-square rounded-2xl flex flex-col items-center justify-center text-sm font-semibold transition-all duration-150 select-none ';

                                            if (isSelected) {
                                                cellClass += 'bg-[#41431B] text-white shadow-md shadow-[#41431B]/20 scale-[1.03]';
                                            } else if (cell.isPast) {
                                                cellClass += 'bg-transparent text-[#C7C5B8] cursor-not-allowed';
                                            } else if (hasAvailable) {
                                                cellClass +=
                                                    'bg-[#F1F4E9] text-[#2E3016] border border-[#CFD7BC] hover:bg-[#DDE4CB] hover:border-[#AEB784] cursor-pointer';
                                            } else {
                                                cellClass += 'bg-[#FAF9F5] text-[#B3B2A6] border border-dashed border-[#E6E3D7] cursor-not-allowed';
                                            }

                                            if (cell.isToday && !isSelected) {
                                                cellClass += ' ring-2 ring-[#41431B]/50 ring-offset-1';
                                            }

                                            return (
                                                <button
                                                    key={cell.dateStr}
                                                    type="button"
                                                    disabled={isDisabled}
                                                    onClick={() => handleSelectDate(cell)}
                                                    title={
                                                        cell.isPast
                                                            ? 'Past date'
                                                            : hasAvailable
                                                                ? `${cell.availableCount} available slot${cell.availableCount > 1 ? 's' : ''}`
                                                                : 'No counselor availability'
                                                    }
                                                    className={cellClass}
                                                >
                                                    <span>{cell.day}</span>
                                                    {hasAvailable && (
                                                        <span
                                                            className={`mt-1 w-1.5 h-1.5 rounded-full ${
                                                                isSelected ? 'bg-[#D6DEC1]' : 'bg-[#6B7E52]'
                                                            }`}
                                                        />
                                                    )}
                                                    {cell.isToday && !hasAvailable && (
                                                        <span className="mt-1 text-[9px] font-bold uppercase tracking-tighter text-[#6B7048]">
                                                            Today
                                                        </span>
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>

                                    {/* Legend */}
                                    <div className="mt-5 pt-4 border-t border-[#F0ECE0] flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#666858]">
                                        <span className="inline-flex items-center gap-2">
                                            <span className="w-3 h-3 rounded-md bg-[#F1F4E9] border border-[#CFD7BC]" />
                                            Available
                                        </span>
                                        <span className="inline-flex items-center gap-2">
                                            <span className="w-3 h-3 rounded-md bg-[#41431B]" />
                                            Selected
                                        </span>
                                        <span className="inline-flex items-center gap-2">
                                            <span className="w-3 h-3 rounded-md ring-2 ring-[#41431B]/50 bg-white" />
                                            Today
                                        </span>
                                        <span className="inline-flex items-center gap-2">
                                            <span className="w-3 h-3 rounded-md bg-[#FAF9F5] border border-dashed border-[#DFDCD0]" />
                                            Unavailable
                                        </span>
                                        {totalUpcomingAvailable > 0 && (
                                            <span className="ml-auto font-semibold text-[#5C6E45]">
                                                {totalUpcomingAvailable} open slot{totalUpcomingAvailable !== 1 ? 's' : ''} upcoming
                                            </span>
                                        )}
                                    </div>
                                </>
                            )}
                        </section>

                        {/* STEP 2 — Select Time */}
                        <section
                            ref={step2Ref}
                            className="bg-white rounded-3xl border border-[#E6E2D3] shadow-sm p-5 sm:p-6"
                        >
                            <div className="flex flex-wrap items-start justify-between gap-2 mb-5">
                                <div>
                                    <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#6B7048]">
                                        Step 2
                                    </span>
                                    <h2 className="text-xl font-bold text-[#2E3016] mt-0.5 flex items-center gap-2">
                                        <Clock size={20} className="text-[#41431B]" />
                                        Select Time
                                    </h2>
                                </div>
                                {selectedDate && (
                                    <span className="text-xs font-semibold px-3 py-1.5 rounded-full bg-[#F4F5EE] text-[#41431B] border border-[#DCE0CE]">
                                        {formatDisplayDate(selectedDate)}
                                    </span>
                                )}
                            </div>

                            {loadingSlots ? (
                                <div className="py-10 flex items-center justify-center gap-2 text-sm text-[#787A6B]">
                                    <Loader2 size={18} className="animate-spin text-[#6B7E52]" />
                                    Loading time slots…
                                </div>
                            ) : !selectedDate ? (
                                <div className="rounded-2xl bg-[#FAF8F2] border border-dashed border-[#DFDCD0] py-10 px-6 text-center">
                                    <CalendarDays size={28} className="mx-auto text-[#AEB784] mb-2" />
                                    <p className="text-sm font-semibold text-[#4E503B]">
                                        {totalUpcomingAvailable === 0
                                            ? 'No counseling slots are currently available'
                                            : 'Choose an available date from the calendar'}
                                    </p>
                                    <p className="text-xs text-[#787A6B] mt-1 max-w-sm mx-auto">
                                        {totalUpcomingAvailable === 0
                                            ? 'Your counselor has not published upcoming availability yet. You can still message them directly anytime.'
                                            : 'Dates highlighted in soft sage have open counseling sessions.'}
                                    </p>
                                </div>
                            ) : slotsForSelectedDate.length === 0 ? (
                                <div className="rounded-2xl bg-[#FAF8F2] border border-dashed border-[#DFDCD0] py-10 px-6 text-center">
                                    <CalendarX2 size={28} className="mx-auto text-[#AEB784] mb-2" />
                                    <p className="text-sm font-semibold text-[#4E503B]">
                                        No slots available on this date
                                    </p>
                                    <p className="text-xs text-[#787A6B] mt-1">
                                        Please pick another highlighted date on the calendar.
                                    </p>
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {slotsForSelectedDate.map((slot) => {
                                        const start = getSlotStartTime(slot);
                                        const end = getSlotEndTime(slot);
                                        const duration = getSlotDuration(slot);
                                        const rawStatus = getSlotStatus(slot);
                                        const past = isSlotInPast(slot.date, start);
                                        const available = isSlotAvailable(slot);
                                        const isSelected = selectedSlotId === slot.id;
                                        const isMine = slot.bookedByUid === activeUid;
                                        const slotCounselor = resolveCounselor(slot);

                                        let stateLabel = 'Available';
                                        let stateBadgeClass = 'bg-[#E9EFE1] text-[#4A6132]';
                                        let cardClass =
                                            'group relative w-full text-left p-4 rounded-2xl border transition-all duration-150 ';

                                        if (isSelected) {
                                            stateLabel = 'Selected';
                                            stateBadgeClass = 'bg-white/20 text-white';
                                            cardClass += 'bg-[#41431B] border-[#41431B] text-white shadow-md shadow-[#41431B]/15';
                                        } else if (available) {
                                            cardClass +=
                                                'bg-white border-[#DDE2D2] text-[#2E3016] hover:border-[#7B8B5C] hover:bg-[#F8FAF4] cursor-pointer';
                                        } else if (isMine && (rawStatus === 'booked' || rawStatus === 'confirmed')) {
                                            stateLabel = rawStatus === 'confirmed' ? 'Your Session (Approved)' : 'Your Request (Pending)';
                                            stateBadgeClass = rawStatus === 'confirmed' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700';
                                            cardClass += 'bg-[#FAF9F5] border-[#E5E2D6] text-[#666858] cursor-not-allowed';
                                        } else if (rawStatus === 'booked' || rawStatus === 'confirmed' || slot.isBooked) {
                                            stateLabel = 'Booked';
                                            stateBadgeClass = 'bg-stone-100 text-stone-600';
                                            cardClass += 'bg-stone-50 border-stone-200 text-stone-400 cursor-not-allowed';
                                        } else if (past) {
                                            stateLabel = 'Past';
                                            stateBadgeClass = 'bg-stone-100 text-stone-500';
                                            cardClass += 'bg-stone-50 border-stone-200 text-stone-400 cursor-not-allowed';
                                        } else {
                                            stateLabel = 'Unavailable';
                                            stateBadgeClass = 'bg-stone-100 text-stone-500';
                                            cardClass += 'bg-stone-50 border-stone-200 text-stone-400 cursor-not-allowed';
                                        }

                                        return (
                                            <button
                                                key={slot.id}
                                                type="button"
                                                disabled={!available}
                                                onClick={() => handleSelectSlot(slot)}
                                                className={cardClass}
                                            >
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="flex items-center gap-2 font-bold text-[15px]">
                                                        <Clock
                                                            size={16}
                                                            className={
                                                                isSelected
                                                                    ? 'text-[#D6DEC1]'
                                                                    : available
                                                                        ? 'text-[#6B7E52]'
                                                                        : 'text-stone-400'
                                                            }
                                                        />
                                                        <span>{formatTimeRange(start, end)}</span>
                                                    </div>
                                                    {isSelected && (
                                                        <CheckCircle2 size={18} className="text-[#D6DEC1] flex-shrink-0" />
                                                    )}
                                                </div>
                                                <div className="mt-2.5 flex items-center justify-between gap-2">
                                                    <span
                                                        className={`text-xs truncate ${
                                                            isSelected ? 'text-white/80' : 'text-[#7A7C6D]'
                                                        }`}
                                                    >
                                                        {duration} min · {slotCounselor.name}
                                                    </span>
                                                    <span
                                                        className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap ${stateBadgeClass}`}
                                                    >
                                                        {stateLabel}
                                                    </span>
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </section>

                        {/* Optional Custom Time Request (Collapsed by default for clean UX) */}
                        <div className="bg-white rounded-2xl border border-[#E6E2D3] overflow-hidden shadow-sm">
                            <button
                                type="button"
                                onClick={() => setShowCustomRequest((prev) => !prev)}
                                className="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-[#FAF8F2] transition-colors"
                            >
                                <div className="flex items-center gap-3">
                                    <div className="p-2 rounded-xl bg-[#F4F5EE] text-[#41431B]">
                                        <Info size={18} />
                                    </div>
                                    <div>
                                        <p className="text-sm font-semibold text-[#2E3016]">
                                            Need a different time?
                                        </p>
                                        <p className="text-xs text-[#787A6B]">
                                            Send an optional custom slot request or chat directly with your counselor.
                                        </p>
                                    </div>
                                </div>
                                {showCustomRequest ? (
                                    <ChevronUp size={18} className="text-[#787A6B]" />
                                ) : (
                                    <ChevronDown size={18} className="text-[#787A6B]" />
                                )}
                            </button>

                            {showCustomRequest && (
                                <form
                                    onSubmit={handleSendCustomRequest}
                                    className="px-5 pb-5 pt-2 border-t border-[#F0ECE0] bg-[#FAF8F2]"
                                >
                                    <div className="flex flex-col sm:flex-row gap-2.5">
                                        <input
                                            type="text"
                                            value={customRequest}
                                            onChange={(e) => setCustomRequest(e.target.value)}
                                            placeholder="e.g., Could we meet tomorrow around 4:00 PM?"
                                            className="flex-1 bg-white border border-[#DCD7C7] rounded-xl px-4 py-2.5 text-sm text-[#2E3016] placeholder-[#9B9C8E] focus:outline-none focus:ring-2 focus:ring-[#41431B]/25 focus:border-[#41431B]"
                                        />
                                        <button
                                            type="submit"
                                            disabled={isSendingRequest || !customRequest.trim()}
                                            className="inline-flex items-center justify-center gap-2 bg-[#41431B] text-white px-5 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#525524] transition-colors disabled:opacity-50 whitespace-nowrap"
                                        >
                                            {isSendingRequest ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                                            <span>{isSendingRequest ? 'Sending…' : 'Send Request'}</span>
                                        </button>
                                    </div>
                                </form>
                            )}
                        </div>
                    </div>

                    {/* Right Column: Step 3 (Details) & Step 4 (Confirm Summary) */}
                    <div className="lg:col-span-5 space-y-6 lg:sticky lg:top-8">
                        {/* STEP 3 — Appointment Details */}
                        <section className="bg-white rounded-3xl border border-[#E6E2D3] shadow-sm p-5 sm:p-6">
                            <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#6B7048]">
                                Step 3
                            </span>
                            <h2 className="text-xl font-bold text-[#2E3016] mt-0.5 mb-5 flex items-center gap-2">
                                <FileText size={20} className="text-[#41431B]" />
                                Appointment Details
                            </h2>

                            <div className="space-y-4">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div className="bg-[#FAF8F2] border border-[#E8E4D6] rounded-xl px-3.5 py-2.5">
                                        <label className="text-[11px] font-semibold uppercase tracking-wider text-[#888A78] flex items-center gap-1.5">
                                            <UserRound size={12} /> Student Name
                                        </label>
                                        <p className="text-sm font-semibold text-[#2E3016] mt-0.5 truncate">
                                            {studentName}
                                        </p>
                                    </div>
                                    <div className="bg-[#FAF8F2] border border-[#E8E4D6] rounded-xl px-3.5 py-2.5">
                                        <label className="text-[11px] font-semibold uppercase tracking-wider text-[#888A78] flex items-center gap-1.5">
                                            <Mail size={12} /> Student Email
                                        </label>
                                        <p className="text-sm font-semibold text-[#2E3016] mt-0.5 truncate">
                                            {studentEmail || '—'}
                                        </p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div className="bg-[#FAF8F2] border border-[#E8E4D6] rounded-xl px-3.5 py-2.5">
                                        <label className="text-[11px] font-semibold uppercase tracking-wider text-[#888A78] flex items-center gap-1.5">
                                            <CalendarDays size={12} /> Appointment Date
                                        </label>
                                        <p className={`text-sm font-semibold mt-0.5 ${selectedDate ? 'text-[#2E3016]' : 'text-[#A6A79A]'}`}>
                                            {selectedDate ? formatDisplayDate(selectedDate) : 'Not selected'}
                                        </p>
                                    </div>
                                    <div className="bg-[#FAF8F2] border border-[#E8E4D6] rounded-xl px-3.5 py-2.5">
                                        <label className="text-[11px] font-semibold uppercase tracking-wider text-[#888A78] flex items-center gap-1.5">
                                            <Clock size={12} /> Selected Time
                                        </label>
                                        <p className={`text-sm font-semibold mt-0.5 ${selectedSlot ? 'text-[#2E3016]' : 'text-[#A6A79A]'}`}>
                                            {selectedSlot
                                                ? formatTimeRange(getSlotStartTime(selectedSlot), getSlotEndTime(selectedSlot))
                                                : 'Not selected'}
                                        </p>
                                    </div>
                                </div>

                                <div>
                                    <label
                                        htmlFor="appointment-reason"
                                        className="block text-sm font-semibold text-[#2E3016] mb-1.5"
                                    >
                                        Reason for counseling <span className="text-red-500">*</span>
                                    </label>
                                    <textarea
                                        id="appointment-reason"
                                        rows={3}
                                        maxLength={500}
                                        value={reason}
                                        onChange={(e) => setReason(e.target.value)}
                                        placeholder="Briefly share what you'd like to discuss (e.g., exam stress, career guidance, personal wellbeing)…"
                                        className="w-full rounded-xl border border-[#DCD7C7] bg-white px-4 py-3 text-sm text-[#2E3016] placeholder-[#9B9C8E] focus:outline-none focus:ring-2 focus:ring-[#41431B]/25 focus:border-[#41431B] resize-none transition-colors"
                                    />
                                    <div className="flex justify-between mt-1">
                                        <span className="text-[11px] text-[#888A78]">
                                            {reason.trim().length === 0 ? 'Required to confirm booking' : 'Looks good'}
                                        </span>
                                        <span className="text-[11px] text-[#888A78]">{reason.length}/500</span>
                                    </div>
                                </div>

                                <div>
                                    <label
                                        htmlFor="appointment-notes"
                                        className="block text-sm font-semibold text-[#2E3016] mb-1.5"
                                    >
                                        Additional notes <span className="text-[#888A78] font-normal">(optional)</span>
                                    </label>
                                    <textarea
                                        id="appointment-notes"
                                        rows={2}
                                        maxLength={400}
                                        value={notes}
                                        onChange={(e) => setNotes(e.target.value)}
                                        placeholder="Any preferences or extra context for your counselor…"
                                        className="w-full rounded-xl border border-[#DCD7C7] bg-white px-4 py-2.5 text-sm text-[#2E3016] placeholder-[#9B9C8E] focus:outline-none focus:ring-2 focus:ring-[#41431B]/25 focus:border-[#41431B] resize-none transition-colors"
                                    />
                                </div>
                            </div>
                        </section>

                        {/* STEP 4 — Confirm Booking */}
                        <section className="bg-white rounded-3xl border border-[#D8DCC9] shadow-md overflow-hidden">
                            <div className="bg-[#F2F4EA] border-b border-[#E1E5D3] px-5 sm:px-6 py-4">
                                <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#5F6F42]">
                                    Step 4
                                </span>
                                <h2 className="text-lg font-bold text-[#2E3016] mt-0.5 flex items-center gap-2">
                                    <CalendarCheck2 size={19} className="text-[#41431B]" />
                                    Confirm Booking
                                </h2>
                            </div>

                            <div className="p-5 sm:p-6 space-y-3.5 text-sm">
                                <div className="flex justify-between gap-4">
                                    <span className="text-[#787A6B]">Counselor</span>
                                    <span className="font-semibold text-[#2E3016] text-right">
                                        {previewCounselor?.name || 'College Counselor'}
                                    </span>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <span className="text-[#787A6B]">Student</span>
                                    <span className="font-semibold text-[#2E3016] text-right truncate">
                                        {studentName}
                                    </span>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <span className="text-[#787A6B]">Date</span>
                                    <span className={`font-semibold text-right ${selectedDate ? 'text-[#2E3016]' : 'text-[#A6A79A]'}`}>
                                        {selectedDate ? formatDisplayDate(selectedDate) : 'Select a date'}
                                    </span>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <span className="text-[#787A6B]">Time</span>
                                    <span className={`font-semibold text-right ${selectedSlot ? 'text-[#2E3016]' : 'text-[#A6A79A]'}`}>
                                        {selectedSlot
                                            ? `${formatTimeRange(getSlotStartTime(selectedSlot), getSlotEndTime(selectedSlot))} (${getSlotDuration(selectedSlot)} min)`
                                            : 'Select a time slot'}
                                    </span>
                                </div>
                                <div className="pt-3 border-t border-[#F0ECE0]">
                                    <span className="text-[#787A6B] block mb-1">Reason for appointment</span>
                                    <p className={`text-sm leading-relaxed ${reason.trim() ? 'text-[#2E3016] font-medium' : 'text-[#A6A79A] italic'}`}>
                                        {reason.trim() || 'Enter your reason in Step 3'}
                                    </p>
                                </div>

                                <button
                                    type="button"
                                    disabled={!canConfirm}
                                    onClick={handleConfirmBooking}
                                    className="w-full mt-3 inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-[#41431B] text-white font-semibold text-sm hover:bg-[#525524] transition-all duration-150 shadow-md shadow-[#41431B]/20 disabled:opacity-45 disabled:cursor-not-allowed disabled:shadow-none"
                                >
                                    {submitting ? (
                                        <>
                                            <Loader2 size={18} className="animate-spin" />
                                            <span>Submitting Request…</span>
                                        </>
                                    ) : (
                                        <>
                                            <CheckCircle2 size={18} />
                                            <span>Confirm Appointment</span>
                                        </>
                                    )}
                                </button>

                                <p className="text-[11px] text-center text-[#888A78] pt-1">
                                    Need immediate support?{' '}
                                    <button
                                        type="button"
                                        onClick={() => navigate('/chat-counselor')}
                                        className="font-semibold text-[#41431B] hover:underline"
                                    >
                                        Chat with Counselor anytime
                                    </button>{' '}
                                    (no appointment required).
                                </p>
                            </div>
                        </section>
                    </div>
                </div>
            )}

            {/* MY APPOINTMENTS SECTION */}
            <section
                ref={myAppointmentsRef}
                className="pt-4 scroll-mt-8"
            >
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-5">
                    <div>
                        <h2 className="text-2xl font-bold text-[#2E3016] tracking-tight">
                            My Appointments
                        </h2>
                        <p className="text-sm text-[#666858] mt-1">
                            Track your counseling requests, approval status, and upcoming sessions.
                        </p>
                    </div>

                    {/* Filter Pills */}
                    <div className="flex flex-wrap gap-2">
                        {APPOINTMENT_FILTERS.map((f) => {
                            const count = filterCounts[f.key] || 0;
                            const isActive = activeFilter === f.key;
                            return (
                                <button
                                    key={f.key}
                                    type="button"
                                    onClick={() => setActiveFilter(f.key)}
                                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all border ${
                                        isActive
                                            ? 'bg-[#41431B] text-white border-[#41431B] shadow-sm'
                                            : 'bg-white text-[#5D5F4D] border-[#DFDCD0] hover:border-[#AEB784]'
                                    }`}
                                >
                                    {f.label}
                                    <span className={`ml-1.5 ${isActive ? 'text-[#D6DEC1]' : 'text-[#8E9080]'}`}>
                                        {count}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {appointmentsError && (
                    <div className="bg-red-50 border border-red-200 text-red-800 rounded-2xl p-4 mb-4 flex items-start gap-3 text-sm">
                        <AlertCircle size={18} className="flex-shrink-0 mt-0.5 text-red-600" />
                        <p>{appointmentsError}</p>
                    </div>
                )}

                {loadingAppointments ? (
                    <div className="bg-white rounded-3xl border border-[#E6E2D3] p-12 flex flex-col items-center justify-center text-[#787A6B]">
                        <Loader2 size={26} className="animate-spin text-[#6B7E52] mb-2" />
                        <p className="text-sm font-medium">Loading your appointments…</p>
                    </div>
                ) : filteredAppointments.length === 0 ? (
                    <div className="bg-white rounded-3xl border border-[#E6E2D3] p-12 text-center shadow-sm">
                        <div className="w-14 h-14 rounded-full bg-[#F4F5EE] text-[#7D8C61] flex items-center justify-center mx-auto mb-4">
                            <CalendarDays size={26} />
                        </div>
                        <h3 className="text-lg font-bold text-[#2E3016]">
                            {activeFilter === 'all'
                                ? 'No appointments yet'
                                : `No ${activeFilter} appointments`}
                        </h3>
                        <p className="text-sm text-[#787A6B] mt-1 max-w-sm mx-auto">
                            {activeFilter === 'all'
                                ? 'Select an available date and time above to schedule your first counseling session.'
                                : 'Try switching filters to view your other counseling appointments.'}
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {filteredAppointments.map((appt) => {
                            const statusMeta = getAppointmentStatusMeta(appt.status);
                            const isPending = statusMeta.key === 'pending';
                            const isApproved = statusMeta.key === 'approved';
                            const counselorInfo = resolveCounselor(appt);

                            return (
                                <article
                                    key={appt.id}
                                    className="bg-white rounded-2xl border border-[#E6E2D3] hover:border-[#CFD5BC] shadow-sm hover:shadow-md transition-all p-5 flex flex-col justify-between gap-4"
                                >
                                    <div>
                                        <div className="flex items-start justify-between gap-3 mb-3">
                                            <div>
                                                <p className="text-base font-bold text-[#2E3016]">
                                                    {formatDisplayDate(appt.date)}
                                                </p>
                                                <p className="text-sm text-[#5F6F42] font-semibold flex items-center gap-1.5 mt-0.5">
                                                    <Clock size={14} />
                                                    {formatTimeRange(appt.startTime, appt.endTime)}
                                                    {appt.duration ? (
                                                        <span className="text-xs font-normal text-[#888A78]">
                                                            ({appt.duration} min)
                                                        </span>
                                                    ) : null}
                                                </p>
                                            </div>

                                            <span
                                                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border whitespace-nowrap ${statusMeta.badgeClass}`}
                                            >
                                                <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                                                {statusMeta.label}
                                            </span>
                                        </div>

                                        <div className="space-y-2 text-sm">
                                            <p className="text-[#5D5F4D] flex items-center gap-2">
                                                <UserRound size={15} className="text-[#8E9080] flex-shrink-0" />
                                                <span className="font-medium text-[#2E3016]">{counselorInfo.name}</span>
                                            </p>
                                            <div className="bg-[#FAF8F2] border border-[#EEEADF] rounded-xl px-3.5 py-2.5">
                                                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#888A78] mb-0.5">
                                                    Reason
                                                </p>
                                                <p className="text-sm text-[#2E3016] leading-relaxed">
                                                    {appt.reason || 'Counseling Session'}
                                                </p>
                                                {appt.notes && (
                                                    <p className="text-xs text-[#666858] mt-1.5 pt-1.5 border-t border-[#E8E4D6]">
                                                        <span className="font-semibold">Notes:</span> {appt.notes}
                                                    </p>
                                                )}
                                            </div>
                                            {statusMeta.key === 'rejected' && appt.remark && (
                                                <div className="bg-red-50/70 border border-red-100 rounded-xl px-3.5 py-2 text-xs text-red-700">
                                                    <span className="font-semibold">Counselor note:</span> {appt.remark}
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {(isPending || isApproved) && (
                                        <div className="pt-3 border-t border-[#F0ECE0] flex items-center justify-between gap-3">
                                            {isApproved ? (
                                                <button
                                                    type="button"
                                                    onClick={() => navigate('/chat-counselor')}
                                                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#41431B] bg-[#F2F4EA] hover:bg-[#E4E9D6] px-3.5 py-2 rounded-lg transition-colors"
                                                >
                                                    <MessageCircle size={14} />
                                                    Open Counselor Chat
                                                </button>
                                            ) : (
                                                <span className="text-xs text-[#888A78]">
                                                    Awaiting counselor review
                                                </span>
                                            )}

                                            {isPending && (
                                                <button
                                                    type="button"
                                                    onClick={() => setCancelTarget(appt)}
                                                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:text-red-700 hover:bg-red-50 px-3 py-1.5 rounded-lg transition-colors"
                                                >
                                                    <Ban size={14} />
                                                    Cancel Request
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </article>
                            );
                        })}
                    </div>
                )}
            </section>

            {/* Cancel Confirmation Modal */}
            {cancelTarget && (
                <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4">
                    <div className="bg-white rounded-3xl border border-[#E6E2D3] shadow-2xl max-w-md w-full p-6">
                        <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mb-4">
                            <Trash2 size={22} />
                        </div>
                        <h3 className="text-xl font-bold text-[#2E3016]">Cancel pending appointment?</h3>
                        <p className="text-sm text-[#666858] mt-2 leading-relaxed">
                            This will cancel your request for{' '}
                            <span className="font-semibold text-[#2E3016]">
                                {formatDisplayDate(cancelTarget.date)}
                            </span>{' '}
                            at{' '}
                            <span className="font-semibold text-[#2E3016]">
                                {formatTimeRange(cancelTarget.startTime, cancelTarget.endTime)}
                            </span>{' '}
                            and make the slot available again.
                        </p>
                        <div className="flex items-center justify-end gap-3 mt-6">
                            <button
                                type="button"
                                disabled={Boolean(cancellingId)}
                                onClick={() => setCancelTarget(null)}
                                className="px-4 py-2.5 rounded-xl text-sm font-semibold text-[#5D5F4D] hover:bg-[#F7F5EE] transition-colors"
                            >
                                Keep Appointment
                            </button>
                            <button
                                type="button"
                                disabled={cancellingId === cancelTarget.id}
                                onClick={() => handleCancelAppointment(cancelTarget)}
                                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-red-600 text-white hover:bg-red-700 transition-colors disabled:opacity-60"
                            >
                                {cancellingId === cancelTarget.id && <Loader2 size={15} className="animate-spin" />}
                                <span>Yes, Cancel</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default SlotBooking;
