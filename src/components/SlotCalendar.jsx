import { useState, useEffect, useMemo } from 'react';
import {
    Plus,
    Calendar as CalendarIcon,
    Clock,
    Check,
    XCircle,
    Trash2,
    AlertCircle,
    CheckCircle2,
    Loader2,
    UserRound,
    Mail,
    Layers,
    CalendarCheck2,
    CheckCheck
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
    deleteDoc,
    writeBatch,
    runTransaction,
    serverTimestamp
} from 'firebase/firestore';
import { db, auth } from '../firebaseConfig';
import {
    DURATION_OPTIONS,
    getTodayDateStr,
    formatDisplayDate,
    formatShortDate,
    formatTime12h,
    formatTimeRange,
    getSlotStartTime,
    getSlotEndTime,
    getSlotDuration,
    getSlotStatus,
    timeToMinutes,
    minutesToTime,
    isSlotInPast,
    doSlotsOverlap,
    generateTimeSlots,
    getAppointmentStatusMeta,
    getFirestoreErrorMessage
} from '../utils/appointmentUtils';

const REQUEST_FILTERS = [
    { key: 'pending', label: 'Pending' },
    { key: 'approved', label: 'Approved' },
    { key: 'completed', label: 'Completed' },
    { key: 'rejected', label: 'Rejected' },
    { key: 'cancelled', label: 'Cancelled' },
    { key: 'all', label: 'All' }
];

const SlotCalendar = () => {
    const [authUser, setAuthUser] = useState(null);
    const [authReady, setAuthReady] = useState(false);
    const [verifiedCounselor, setVerifiedCounselor] = useState(null);
    const [sessionIssue, setSessionIssue] = useState(null);

    const [slots, setSlots] = useState([]);
    const [appointments, setAppointments] = useState([]);
    const [loadingSlots, setLoadingSlots] = useState(true);
    const [loadingAppointments, setLoadingAppointments] = useState(true);
    const [errorMsg, setErrorMsg] = useState('');
    const [toast, setToast] = useState(null);

    // Add availability form state
    const todayStr = useMemo(() => getTodayDateStr(), []);
    const [date, setDate] = useState(todayStr);
    const [startTime, setStartTime] = useState('09:00');
    const [endTime, setEndTime] = useState('11:00');
    const [duration, setDuration] = useState(30);
    const [mode, setMode] = useState('multiple'); // 'multiple' | 'single'
    const [savingSlots, setSavingSlots] = useState(false);

    // Appointment requests controls
    const [activeTab, setActiveTab] = useState('requests'); // 'requests' | 'slots'
    const [requestFilter, setRequestFilter] = useState('pending');
    const [rejectionRemark, setRejectionRemark] = useState({});
    const [actionId, setActionId] = useState(null);
    const [slotDateFilter, setSlotDateFilter] = useState('upcoming'); // 'upcoming' | 'all' | specific date

    const counselorUid = verifiedCounselor?.uid || null;
    const counselorName =
        verifiedCounselor?.fullName ||
        verifiedCounselor?.name ||
        (authUser && verifiedCounselor ? authUser.displayName : '') ||
        verifiedCounselor?.email ||
        'College Counselor';
    const counselorEmail = verifiedCounselor?.email || (authUser && verifiedCounselor ? authUser.email : '') || '';

    const handleSwitchToCounselorLogin = async () => {
        try {
            await signOut(auth);
        } catch {
            // ignore
        }
        localStorage.removeItem('counselor_currentUser');
        window.location.href = '/counselor-login';
    };

    const showToast = (type, message) => setToast({ type, message });

    useEffect(() => {
        if (!toast) return;
        const timer = setTimeout(() => setToast(null), 5000);
        return () => clearTimeout(timer);
    }, [toast]);

    // Wait for Firebase Auth and verify signed-in account has role === 'counselor'
    useEffect(() => {
        let cancelled = false;
        const unsub = onAuthStateChanged(auth, async (fbUser) => {
            if (cancelled) return;
            setAuthUser(fbUser);

            if (!fbUser) {
                setVerifiedCounselor(null);
                setSessionIssue('Your Firebase session has expired. Please sign in to the Counselor Portal again.');
                setLoadingSlots(false);
                setLoadingAppointments(false);
                setAuthReady(true);
                return;
            }

            try {
                const userSnap = await getDoc(doc(db, 'users', fbUser.uid));
                if (cancelled) return;

                if (!userSnap.exists()) {
                    setVerifiedCounselor(null);
                    setSessionIssue('Counselor profile not found in Firestore. Please check your users document.');
                    setLoadingSlots(false);
                    setLoadingAppointments(false);
                    setAuthReady(true);
                    return;
                }

                const userData = userSnap.data();
                if (userData.role !== 'counselor') {
                    setVerifiedCounselor(null);
                    setSessionIssue(
                        `This browser is currently signed in to Firebase as a ${userData.role || 'non-counselor'} (${userData.fullName || userData.name || userData.email}). Please sign out and log in as a counselor to manage slots and appointments.`
                    );
                    setErrorMsg('');
                    setLoadingSlots(false);
                    setLoadingAppointments(false);
                    setAuthReady(true);
                    return;
                }

                const cleanProfile = { ...userData, uid: fbUser.uid };
                setVerifiedCounselor(cleanProfile);
                setSessionIssue(null);
                setErrorMsg('');
                try {
                    localStorage.setItem('counselor_currentUser', JSON.stringify(cleanProfile));
                } catch {
                    // ignore
                }
            } catch (err) {
                if (cancelled) return;
                console.error('Error verifying counselor session:', err);
                setVerifiedCounselor(null);
                setSessionIssue(getFirestoreErrorMessage(err, 'Unable to verify your counselor session.'));
                setLoadingSlots(false);
                setLoadingAppointments(false);
            } finally {
                if (!cancelled) setAuthReady(true);
            }
        });
        return () => {
            cancelled = true;
            unsub();
        };
    }, []);

    // Auto-adjust endTime when switching to single mode or changing duration
    useEffect(() => {
        if (mode !== 'single') return;
        const s = timeToMinutes(startTime);
        if (s !== null && s + duration <= 23 * 60 + 59) {
            setEndTime(minutesToTime(s + duration));
        }
    }, [mode, startTime, duration]);

    // Real-time listener for counselor slots (runs only after counselor auth is verified)
    useEffect(() => {
        if (!authReady || !counselorUid) return;
        setLoadingSlots(true);

        const unsub = onSnapshot(
            collection(db, 'counselorSlots'),
            (snapshot) => {
                const rows = snapshot.docs
                    .map((d) => ({ id: d.id, ...d.data() }))
                    .filter((s) => !s.counselorId || s.counselorId === counselorUid);
                rows.sort((a, b) => {
                    if ((a.date || '') !== (b.date || '')) return (a.date || '').localeCompare(b.date || '');
                    return getSlotStartTime(a).localeCompare(getSlotStartTime(b));
                });
                setSlots(rows);
                setErrorMsg('');
                setLoadingSlots(false);
            },
            (err) => {
                console.error('Error loading slots:', err);
                setErrorMsg(getFirestoreErrorMessage(err, 'Failed to load availability slots.'));
                setLoadingSlots(false);
            }
        );
        return () => unsub();
    }, [authReady, counselorUid]);

    // Real-time listeners for counselor appointments (strictly scoped queries that pass Firestore rules static validation)
    useEffect(() => {
        if (!authReady || !counselorUid) return;
        setLoadingAppointments(true);

        let ownRows = [];
        let unassignedRows = [];
        let ownLoaded = false;
        let unassignedLoaded = false;

        const sortAndCommit = () => {
            const mergedMap = new Map();
            [...ownRows, ...unassignedRows].forEach((row) => mergedMap.set(row.id, row));
            const rows = Array.from(mergedMap.values());
            rows.sort((a, b) => {
                const statusOrder = { pending: 0, approved: 1, completed: 2, rejected: 3, cancelled: 4 };
                const aKey = getAppointmentStatusMeta(a.status).key;
                const bKey = getAppointmentStatusMeta(b.status).key;
                if (statusOrder[aKey] !== statusOrder[bKey]) {
                    return (statusOrder[aKey] ?? 9) - (statusOrder[bKey] ?? 9);
                }
                const dCmp = (a.date || '').localeCompare(b.date || '');
                if (dCmp !== 0) return dCmp;
                return (a.startTime || '').localeCompare(b.startTime || '');
            });
            setAppointments(rows);
            if (ownLoaded || unassignedLoaded) {
                setLoadingAppointments(false);
            }
        };

        const ownQuery = query(
            collection(db, 'appointments'),
            where('counselorId', '==', counselorUid)
        );
        const unassignedQuery = query(
            collection(db, 'appointments'),
            where('counselorId', '==', null)
        );

        const unsubOwn = onSnapshot(
            ownQuery,
            (snapshot) => {
                ownRows = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
                ownLoaded = true;
                setErrorMsg('');
                sortAndCommit();
            },
            (err) => {
                console.error('Error loading counselor appointments:', err);
                setErrorMsg(getFirestoreErrorMessage(err, 'Failed to load appointment requests.'));
                ownLoaded = true;
                setLoadingAppointments(false);
            }
        );

        const unsubUnassigned = onSnapshot(
            unassignedQuery,
            (snapshot) => {
                unassignedRows = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
                unassignedLoaded = true;
                sortAndCommit();
            },
            (err) => {
                console.warn('Unassigned appointments query error:', err);
                unassignedLoaded = true;
                sortAndCommit();
            }
        );

        return () => {
            unsubOwn();
            unsubUnassigned();
        };
    }, [authReady, counselorUid]);

    // Merge any legacy booked counselorSlots that don't yet have an appointments document
    const allRequests = useMemo(() => {
        const linkedSlotIds = new Set(appointments.map((a) => a.slotId).filter(Boolean));
        const legacy = slots
            .filter((s) => {
                const st = getSlotStatus(s);
                return (s.isBooked || st === 'booked' || st === 'confirmed' || st === 'rejected' || st === 'completed') && !linkedSlotIds.has(s.id) && s.bookedByUid;
            })
            .map((s) => {
                const st = getSlotStatus(s);
                return {
                    id: `legacy_${s.id}`,
                    slotId: s.id,
                    isLegacySlot: true,
                    studentId: s.bookedByUid,
                    studentName: s.bookedBy || s.bookedByEmail || 'Student',
                    studentEmail: s.bookedByEmail || '',
                    counselorId: s.counselorId || counselorUid,
                    counselorName: s.counselorName || counselorName,
                    date: s.date,
                    startTime: getSlotStartTime(s),
                    endTime: getSlotEndTime(s),
                    duration: getSlotDuration(s),
                    reason: s.reason || 'Counseling Session',
                    notes: s.notes || '',
                    status: st === 'confirmed' ? 'approved' : st === 'booked' ? 'pending' : st,
                    remark: s.remark || ''
                };
            });

        return [...appointments, ...legacy];
    }, [appointments, slots, counselorUid, counselorName]);

    // Candidate slots preview with overlap/past detection
    const previewSlots = useMemo(() => {
        if (!date || !startTime || !endTime) return [];
        const rawCandidates =
            mode === 'single'
                ? (() => {
                      const s = timeToMinutes(startTime);
                      const e = timeToMinutes(endTime);
                      if (s === null || e === null || e <= s) return [];
                      return [{ startTime, endTime, duration: e - s }];
                  })()
                : generateTimeSlots(startTime, endTime, duration);

        const existingOnDate = slots.filter((s) => s.date === date);

        return rawCandidates.map((cand) => {
            const candidateObj = { date, startTime: cand.startTime, endTime: cand.endTime };
            const past = isSlotInPast(date, cand.startTime);
            const conflict = existingOnDate.find((ex) => doSlotsOverlap(candidateObj, ex));
            return {
                ...cand,
                isPast: past,
                hasConflict: Boolean(conflict),
                conflictRange: conflict
                    ? formatTimeRange(getSlotStartTime(conflict), getSlotEndTime(conflict))
                    : null
            };
        });
    }, [date, startTime, endTime, duration, mode, slots]);

    const validNewSlots = useMemo(
        () => previewSlots.filter((p) => !p.isPast && !p.hasConflict),
        [previewSlots]
    );

    const formValidationMessage = useMemo(() => {
        if (!date || !startTime || !endTime) return '';
        if (date < todayStr) return 'Cannot create slots for a past date.';
        if (timeToMinutes(endTime) <= timeToMinutes(startTime)) {
            return 'End time must be after start time.';
        }
        if (mode === 'multiple' && previewSlots.length === 0) {
            return `Time range is shorter than the selected ${duration}-minute duration.`;
        }
        if (previewSlots.length > 0 && validNewSlots.length === 0) {
            const allPast = previewSlots.every((p) => p.isPast);
            return allPast
                ? 'All selected times have already passed today.'
                : 'All generated slots overlap with existing slots on this date.';
        }
        return '';
    }, [date, startTime, endTime, duration, mode, todayStr, previewSlots, validNewSlots]);

    const handleAddSlots = async (e) => {
        e.preventDefault();
        if (formValidationMessage) {
            showToast('error', formValidationMessage);
            return;
        }
        if (validNewSlots.length === 0) {
            showToast('error', 'No valid non-overlapping time slots to add.');
            return;
        }

        setSavingSlots(true);
        try {
            const batch = writeBatch(db);
            validNewSlots.forEach((cand) => {
                const newRef = doc(collection(db, 'counselorSlots'));
                batch.set(newRef, {
                    date,
                    startTime: cand.startTime,
                    endTime: cand.endTime,
                    duration: cand.duration,
                    counselorId: counselorUid || null,
                    counselorName,
                    counselorEmail,
                    status: 'available',
                    isBooked: false,
                    bookedBy: null,
                    bookedByEmail: null,
                    bookedByUid: null,
                    appointmentId: null,
                    reason: '',
                    notes: '',
                    remark: '',
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp()
                });
            });
            await batch.commit();

            const skippedCount = previewSlots.length - validNewSlots.length;
            showToast(
                'success',
                `Added ${validNewSlots.length} slot${validNewSlots.length !== 1 ? 's' : ''} for ${formatShortDate(date)}${
                    skippedCount > 0 ? ` (${skippedCount} skipped due to overlap or past time).` : '.'
                }`
            );
        } catch (err) {
            console.error('Error adding slots:', err);
            showToast('error', getFirestoreErrorMessage(err, 'Could not add availability slots.'));
        } finally {
            setSavingSlots(false);
        }
    };

    const handleRemoveSlot = async (slot) => {
        const status = getSlotStatus(slot);
        if (status !== 'available' || slot.isBooked) {
            showToast('error', 'Only unbooked available slots can be deleted.');
            return;
        }
        setActionId(slot.id);
        try {
            await deleteDoc(doc(db, 'counselorSlots', slot.id));
            showToast('success', `Removed slot ${formatTimeRange(getSlotStartTime(slot), getSlotEndTime(slot))}.`);
        } catch (err) {
            console.error('Delete slot error:', err);
            showToast('error', getFirestoreErrorMessage(err, 'Could not remove slot.'));
        } finally {
            setActionId(null);
        }
    };

    const handleApproveRequest = async (req) => {
        if (!req) return;
        setActionId(req.id);
        try {
            if (!req.isLegacySlot) {
                await runTransaction(db, async (tx) => {
                    const apptRef = doc(db, 'appointments', req.id);
                    const slotRef = req.slotId ? doc(db, 'counselorSlots', req.slotId) : null;
                    const apptSnap = await tx.get(apptRef);
                    if (!apptSnap.exists()) throw new Error('Appointment not found.');
                    if (getAppointmentStatusMeta(apptSnap.data().status).key !== 'pending') {
                        throw new Error('This request has already been processed.');
                    }
                    let slotSnap = null;
                    if (slotRef) slotSnap = await tx.get(slotRef);

                    tx.update(apptRef, {
                        status: 'approved',
                        counselorId: counselorUid || req.counselorId || null,
                        counselorName,
                        updatedAt: serverTimestamp()
                    });
                    if (slotSnap && slotSnap.exists()) {
                        tx.update(slotRef, {
                            status: 'confirmed',
                            isBooked: true,
                            updatedAt: serverTimestamp()
                        });
                    }
                });
            } else if (req.slotId) {
                await runTransaction(db, async (tx) => {
                    const slotRef = doc(db, 'counselorSlots', req.slotId);
                    const slotSnap = await tx.get(slotRef);
                    if (!slotSnap.exists()) throw new Error('Slot not found.');
                    tx.update(slotRef, {
                        status: 'confirmed',
                        isBooked: true,
                        updatedAt: serverTimestamp()
                    });
                });
            }

            const studentUid = req.studentId;
            await Promise.allSettled([
                studentUid
                    ? setDoc(
                          doc(db, 'counselorChats', studentUid),
                          {
                              slotStatus: 'approved',
                              requestedSlot: null,
                              approvedSlot: {
                                  date: req.date,
                                  time: req.startTime,
                                  endTime: req.endTime,
                                  slotId: req.slotId || null,
                                  appointmentId: req.isLegacySlot ? null : req.id
                              }
                          },
                          { merge: true }
                      )
                    : Promise.resolve(),
                addDoc(collection(db, 'studentNotifications'), {
                    text: `Your appointment on ${formatDisplayDate(req.date)} (${formatTimeRange(req.startTime, req.endTime)}) has been approved!`,
                    type: 'slot_approval',
                    studentEmail: req.studentEmail || '',
                    studentUid: studentUid || '',
                    studentId: studentUid || '',
                    read: false,
                    createdAt: serverTimestamp()
                }),
                studentUid
                    ? addDoc(collection(db, 'counselorChats', studentUid, 'messages'), {
                          text: `Your appointment on ${formatDisplayDate(req.date)} (${formatTimeRange(req.startTime, req.endTime)}) was approved by ${counselorName}.`,
                          sender: 'system',
                          createdAt: serverTimestamp()
                      })
                    : Promise.resolve()
            ]);

            showToast('success', `Approved appointment with ${req.studentName}.`);
        } catch (err) {
            console.error('Approve error:', err);
            showToast('error', getFirestoreErrorMessage(err, 'Could not approve appointment.'));
        } finally {
            setActionId(null);
        }
    };

    const handleRejectRequest = async (req) => {
        if (!req) return;
        const remark = (rejectionRemark[req.id] || '').trim() || 'No reason provided';
        setActionId(req.id);
        try {
            if (!req.isLegacySlot) {
                await runTransaction(db, async (tx) => {
                    const apptRef = doc(db, 'appointments', req.id);
                    const slotRef = req.slotId ? doc(db, 'counselorSlots', req.slotId) : null;
                    const apptSnap = await tx.get(apptRef);
                    if (!apptSnap.exists()) throw new Error('Appointment not found.');
                    if (getAppointmentStatusMeta(apptSnap.data().status).key !== 'pending') {
                        throw new Error('This request has already been processed.');
                    }
                    let slotSnap = null;
                    if (slotRef) slotSnap = await tx.get(slotRef);

                    tx.update(apptRef, {
                        status: 'rejected',
                        remark,
                        updatedAt: serverTimestamp()
                    });
                    // Release slot so another student can book it while rejected history stays in appointments
                    if (slotSnap && slotSnap.exists()) {
                        tx.update(slotRef, {
                            status: 'available',
                            isBooked: false,
                            bookedBy: null,
                            bookedByEmail: null,
                            bookedByUid: null,
                            appointmentId: null,
                            reason: '',
                            notes: '',
                            remark: '',
                            updatedAt: serverTimestamp()
                        });
                    }
                });
            } else if (req.slotId) {
                await runTransaction(db, async (tx) => {
                    const slotRef = doc(db, 'counselorSlots', req.slotId);
                    const slotSnap = await tx.get(slotRef);
                    if (!slotSnap.exists()) throw new Error('Slot not found.');
                    tx.update(slotRef, {
                        status: 'rejected',
                        remark,
                        updatedAt: serverTimestamp()
                    });
                });
            }

            const studentUid = req.studentId;
            await Promise.allSettled([
                studentUid
                    ? setDoc(
                          doc(db, 'counselorChats', studentUid),
                          {
                              slotStatus: 'rejected',
                              requestedSlot: null
                          },
                          { merge: true }
                      )
                    : Promise.resolve(),
                addDoc(collection(db, 'studentNotifications'), {
                    text: `Your appointment request for ${formatDisplayDate(req.date)} (${formatTimeRange(req.startTime, req.endTime)}) was rejected. Reason: ${remark}`,
                    type: 'slot_rejection',
                    studentEmail: req.studentEmail || '',
                    studentUid: studentUid || '',
                    studentId: studentUid || '',
                    read: false,
                    createdAt: serverTimestamp()
                })
            ]);

            setRejectionRemark((prev) => ({ ...prev, [req.id]: '' }));
            showToast('success', `Rejected appointment request from ${req.studentName}. Slot is now open again.`);
        } catch (err) {
            console.error('Reject error:', err);
            showToast('error', getFirestoreErrorMessage(err, 'Could not reject appointment.'));
        } finally {
            setActionId(null);
        }
    };

    const handleMarkCompleted = async (req) => {
        if (!req) return;
        setActionId(req.id);
        try {
            if (!req.isLegacySlot) {
                await runTransaction(db, async (tx) => {
                    const apptRef = doc(db, 'appointments', req.id);
                    const slotRef = req.slotId ? doc(db, 'counselorSlots', req.slotId) : null;
                    let slotSnap = null;
                    if (slotRef) slotSnap = await tx.get(slotRef);
                    tx.update(apptRef, {
                        status: 'completed',
                        updatedAt: serverTimestamp()
                    });
                    if (slotSnap && slotSnap.exists()) {
                        tx.update(slotRef, {
                            status: 'completed',
                            updatedAt: serverTimestamp()
                        });
                    }
                });
            } else if (req.slotId) {
                await runTransaction(db, async (tx) => {
                    const slotRef = doc(db, 'counselorSlots', req.slotId);
                    tx.update(slotRef, { status: 'completed', updatedAt: serverTimestamp() });
                });
            }
            showToast('success', `Marked session with ${req.studentName} as completed.`);
        } catch (err) {
            console.error('Complete error:', err);
            showToast('error', getFirestoreErrorMessage(err, 'Could not mark session as completed.'));
        } finally {
            setActionId(null);
        }
    };

    // Counts for KPI cards and filter pills
    const stats = useMemo(() => {
        const availableCount = slots.filter(
            (s) => s.date >= todayStr && getSlotStatus(s) === 'available' && !s.isBooked && !isSlotInPast(s.date, getSlotStartTime(s))
        ).length;
        const counts = { all: allRequests.length, pending: 0, approved: 0, completed: 0, rejected: 0, cancelled: 0 };
        allRequests.forEach((r) => {
            const k = getAppointmentStatusMeta(r.status).key;
            if (counts[k] !== undefined) counts[k] += 1;
        });
        return { availableCount, ...counts };
    }, [slots, allRequests, todayStr]);

    const filteredRequests = useMemo(() => {
        if (requestFilter === 'all') return allRequests;
        return allRequests.filter((r) => getAppointmentStatusMeta(r.status).key === requestFilter);
    }, [allRequests, requestFilter]);

    // Group slots by date for availability list
    const groupedSlots = useMemo(() => {
        const filtered = slots.filter((s) => {
            if (slotDateFilter === 'upcoming') return !s.date || s.date >= todayStr;
            if (slotDateFilter === 'all') return true;
            return s.date === slotDateFilter;
        });
        const map = {};
        filtered.forEach((s) => {
            const d = s.date || 'Unscheduled';
            if (!map[d]) map[d] = [];
            map[d].push(s);
        });
        return Object.entries(map).sort(([a], [b]) => a.localeCompare(b));
    }, [slots, slotDateFilter, todayStr]);

    return (
        <div className="space-y-6">
            {/* Toast */}
            {toast && (
                <div
                    role="status"
                    className={`fixed bottom-6 right-6 z-50 max-w-md flex items-start gap-3 px-4 py-3.5 rounded-2xl shadow-xl border ${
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
                        aria-label="Dismiss"
                    >
                        <XCircle size={16} />
                    </button>
                </div>
            )}

            {sessionIssue && (
                <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-sm">
                    <div className="flex items-start gap-3">
                        <AlertCircle size={18} className="flex-shrink-0 mt-0.5 text-amber-600" />
                        <p>{sessionIssue}</p>
                    </div>
                    <button
                        type="button"
                        onClick={handleSwitchToCounselorLogin}
                        className="px-4 py-2 rounded-xl bg-[#41431B] text-white text-xs font-semibold hover:bg-[#525524] transition-colors whitespace-nowrap self-start sm:self-auto"
                    >
                        Log In as Counselor
                    </button>
                </div>
            )}

            {errorMsg && (
                <div className="bg-red-50 border border-red-200 text-red-800 rounded-2xl p-4 flex items-start gap-3 text-sm">
                    <AlertCircle size={18} className="flex-shrink-0 mt-0.5 text-red-600" />
                    <p>{errorMsg}</p>
                </div>
            )}

            {/* Quick Summary Stats */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="bg-[#FAF8F2] border border-[#E6E2D3] rounded-2xl p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#787A6B]">Open Slots</p>
                    <p className="text-2xl font-bold text-[#2E3016] mt-1">{stats.availableCount}</p>
                </div>
                <div className="bg-amber-50/70 border border-amber-200/80 rounded-2xl p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-amber-800">Pending Requests</p>
                    <p className="text-2xl font-bold text-amber-900 mt-1">{stats.pending}</p>
                </div>
                <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-2xl p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-emerald-800">Approved Sessions</p>
                    <p className="text-2xl font-bold text-emerald-900 mt-1">{stats.approved}</p>
                </div>
                <div className="bg-stone-100/80 border border-stone-200 rounded-2xl p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-stone-600">Completed</p>
                    <p className="text-2xl font-bold text-stone-800 mt-1">{stats.completed}</p>
                </div>
            </div>

            {/* Add Availability Card */}
            <form
                onSubmit={handleAddSlots}
                className="bg-[#FAF8F2] rounded-2xl p-5 border border-[#E6E2D3] space-y-5"
            >
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                        <h4 className="font-bold text-[#2E3016] text-base flex items-center gap-2">
                            <Layers size={18} className="text-[#41431B]" />
                            Add Available Time Slots
                        </h4>
                        <p className="text-xs text-[#787A6B] mt-0.5">
                            Overlapping and duplicate slots are automatically detected and prevented.
                        </p>
                    </div>

                    <div className="inline-flex bg-white p-1 rounded-xl border border-[#DFDCD0] self-start">
                        <button
                            type="button"
                            onClick={() => setMode('multiple')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                mode === 'multiple' ? 'bg-[#41431B] text-white' : 'text-[#5D5F4D] hover:text-[#2E3016]'
                            }`}
                        >
                            Generate Multiple
                        </button>
                        <button
                            type="button"
                            onClick={() => setMode('single')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                mode === 'single' ? 'bg-[#41431B] text-white' : 'text-[#5D5F4D] hover:text-[#2E3016]'
                            }`}
                        >
                            Single Slot
                        </button>
                    </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7048] mb-1.5">
                            Date
                        </label>
                        <div className="relative">
                            <CalendarIcon size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#888A78]" />
                            <input
                                type="date"
                                required
                                min={todayStr}
                                value={date}
                                onChange={(e) => setDate(e.target.value)}
                                className="w-full pl-9 pr-3 py-2.5 bg-white rounded-xl border border-[#DCD7C7] text-sm text-[#2E3016] focus:outline-none focus:ring-2 focus:ring-[#41431B]/25 focus:border-[#41431B]"
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7048] mb-1.5">
                            Duration
                        </label>
                        <div className="grid grid-cols-3 gap-1.5 bg-white p-1 rounded-xl border border-[#DCD7C7]">
                            {DURATION_OPTIONS.map((mins) => (
                                <button
                                    key={mins}
                                    type="button"
                                    onClick={() => setDuration(mins)}
                                    className={`py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                        duration === mins
                                            ? 'bg-[#41431B] text-white'
                                            : 'text-[#5D5F4D] hover:bg-[#F4F5EE]'
                                    }`}
                                >
                                    {mins} min
                                </button>
                            ))}
                        </div>
                    </div>

                    <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7048] mb-1.5">
                            Start Time
                        </label>
                        <div className="relative">
                            <Clock size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#888A78]" />
                            <input
                                type="time"
                                required
                                value={startTime}
                                onChange={(e) => setStartTime(e.target.value)}
                                className="w-full pl-9 pr-3 py-2.5 bg-white rounded-xl border border-[#DCD7C7] text-sm text-[#2E3016] focus:outline-none focus:ring-2 focus:ring-[#41431B]/25 focus:border-[#41431B]"
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7048] mb-1.5">
                            End Time
                        </label>
                        <div className="relative">
                            <Clock size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#888A78]" />
                            <input
                                type="time"
                                required
                                value={endTime}
                                onChange={(e) => setEndTime(e.target.value)}
                                className="w-full pl-9 pr-3 py-2.5 bg-white rounded-xl border border-[#DCD7C7] text-sm text-[#2E3016] focus:outline-none focus:ring-2 focus:ring-[#41431B]/25 focus:border-[#41431B]"
                            />
                        </div>
                    </div>
                </div>

                {/* Live Slot Preview */}
                {previewSlots.length > 0 && (
                    <div className="bg-white rounded-xl border border-[#E6E2D3] p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                            <span className="text-xs font-semibold text-[#4E503B]">
                                Preview ({validNewSlots.length} ready to add
                                {previewSlots.length - validNewSlots.length > 0
                                    ? ` · ${previewSlots.length - validNewSlots.length} conflict/past`
                                    : ''}
                                )
                            </span>
                            <span className="text-[11px] text-[#888A78]">
                                {formatDisplayDate(date)}
                            </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {previewSlots.map((p, i) => (
                                <span
                                    key={`${p.startTime}-${p.endTime}-${i}`}
                                    title={
                                        p.hasConflict
                                            ? `Overlaps existing slot (${p.conflictRange})`
                                            : p.isPast
                                                ? 'Time already passed'
                                                : 'Ready to add'
                                    }
                                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
                                        p.hasConflict
                                            ? 'bg-red-50 text-red-700 border-red-200 line-through'
                                            : p.isPast
                                                ? 'bg-stone-100 text-stone-500 border-stone-200 line-through'
                                                : 'bg-[#F1F4E9] text-[#3F5328] border-[#CFD7BC]'
                                    }`}
                                >
                                    {formatTimeRange(p.startTime, p.endTime)}
                                </span>
                            ))}
                        </div>
                    </div>
                )}

                {formValidationMessage && (
                    <p className="text-xs font-medium text-red-600 flex items-center gap-1.5">
                        <AlertCircle size={14} /> {formValidationMessage}
                    </p>
                )}

                <div className="flex justify-end">
                    <button
                        type="submit"
                        disabled={savingSlots || Boolean(formValidationMessage) || validNewSlots.length === 0}
                        className="inline-flex items-center justify-center gap-2 bg-[#41431B] text-white hover:bg-[#525524] px-5 py-2.5 rounded-xl text-sm font-semibold transition-colors shadow-sm disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                        {savingSlots ? <Loader2 size={16} className="animate-spin" /> : <Plus size={18} />}
                        <span>
                            {savingSlots
                                ? 'Saving…'
                                : validNewSlots.length > 1
                                    ? `Add ${validNewSlots.length} Slots`
                                    : 'Add Slot'}
                        </span>
                    </button>
                </div>
            </form>

            {/* Tabs: Appointment Requests | Manage Availability Slots */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E2D3] pb-3">
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setActiveTab('requests')}
                        className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
                            activeTab === 'requests'
                                ? 'bg-[#41431B] text-white shadow-sm'
                                : 'bg-[#F7F5EE] text-[#5D5F4D] hover:bg-[#EDE9DC]'
                        }`}
                    >
                        <CalendarCheck2 size={16} />
                        <span>Appointment Requests</span>
                        {stats.pending > 0 && (
                            <span
                                className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                                    activeTab === 'requests'
                                        ? 'bg-amber-400 text-[#2E3016]'
                                        : 'bg-amber-100 text-amber-800'
                                }`}
                            >
                                {stats.pending}
                            </span>
                        )}
                    </button>

                    <button
                        type="button"
                        onClick={() => setActiveTab('slots')}
                        className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
                            activeTab === 'slots'
                                ? 'bg-[#41431B] text-white shadow-sm'
                                : 'bg-[#F7F5EE] text-[#5D5F4D] hover:bg-[#EDE9DC]'
                        }`}
                    >
                        <Clock size={16} />
                        <span>All Time Slots</span>
                        <span
                            className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                                activeTab === 'slots' ? 'bg-white/20 text-white' : 'bg-white text-[#5D5F4D]'
                            }`}
                        >
                            {slots.filter((s) => !s.date || s.date >= todayStr).length}
                        </span>
                    </button>
                </div>
            </div>

            {/* Tab Content: Appointment Requests */}
            {activeTab === 'requests' && (
                <div className="space-y-4">
                    <div className="flex flex-wrap gap-2">
                        {REQUEST_FILTERS.map((f) => {
                            const count = stats[f.key] ?? 0;
                            const isActive = requestFilter === f.key;
                            return (
                                <button
                                    key={f.key}
                                    type="button"
                                    onClick={() => setRequestFilter(f.key)}
                                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                                        isActive
                                            ? 'bg-[#41431B] text-white border-[#41431B]'
                                            : 'bg-white text-[#5D5F4D] border-[#DFDCD0] hover:border-[#AEB784]'
                                    }`}
                                >
                                    {f.label} <span className="ml-1 opacity-75">{count}</span>
                                </button>
                            );
                        })}
                    </div>

                    {loadingAppointments ? (
                        <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#787A6B]">
                            <Loader2 size={20} className="animate-spin text-[#6B7E52]" />
                            Loading appointment requests…
                        </div>
                    ) : filteredRequests.length === 0 ? (
                        <div className="bg-[#FAF8F2] border border-dashed border-[#DCD7C7] rounded-2xl py-12 px-6 text-center">
                            <CalendarCheck2 size={28} className="mx-auto text-[#AEB784] mb-2" />
                            <p className="text-sm font-semibold text-[#4E503B]">
                                No {requestFilter === 'all' ? '' : `${requestFilter} `}appointment requests
                            </p>
                            <p className="text-xs text-[#787A6B] mt-1">
                                New student bookings will appear here in real time.
                            </p>
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {filteredRequests.map((req) => {
                                const meta = getAppointmentStatusMeta(req.status);
                                const isPending = meta.key === 'pending';
                                const isApproved = meta.key === 'approved';
                                const busy = actionId === req.id;

                                return (
                                    <div
                                        key={req.id}
                                        className="bg-white border border-[#E6E2D3] hover:border-[#CFD5BC] rounded-2xl p-5 shadow-sm transition-colors"
                                    >
                                        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                                            <div className="space-y-2 flex-1 min-w-0">
                                                <div className="flex flex-wrap items-center gap-2.5">
                                                    <span className="font-bold text-[#2E3016] text-base">
                                                        {formatDisplayDate(req.date)}
                                                    </span>
                                                    <span className="text-sm font-semibold text-[#5F6F42] inline-flex items-center gap-1">
                                                        <Clock size={14} />
                                                        {formatTimeRange(req.startTime, req.endTime)}
                                                    </span>
                                                    <span
                                                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${meta.badgeClass}`}
                                                    >
                                                        <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
                                                        {meta.label}
                                                    </span>
                                                </div>

                                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[#5D5F4D]">
                                                    <span className="inline-flex items-center gap-1.5 font-medium text-[#2E3016]">
                                                        <UserRound size={14} className="text-[#888A78]" />
                                                        {req.studentName || 'Student'}
                                                    </span>
                                                    {req.studentEmail && (
                                                        <span className="inline-flex items-center gap-1.5 text-xs text-[#787A6B]">
                                                            <Mail size={13} />
                                                            {req.studentEmail}
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="bg-[#FAF8F2] border border-[#EEEADF] rounded-xl px-3.5 py-2.5 text-sm">
                                                    <p className="text-[#2E3016]">
                                                        <span className="font-semibold text-[#6B7048]">Reason: </span>
                                                        {req.reason || 'Counseling Session'}
                                                    </p>
                                                    {req.notes && (
                                                        <p className="text-xs text-[#666858] mt-1">
                                                            <span className="font-semibold">Notes: </span>
                                                            {req.notes}
                                                        </p>
                                                    )}
                                                </div>

                                                {meta.key === 'rejected' && req.remark && (
                                                    <p className="text-xs text-red-600 italic">
                                                        Rejection remark: {req.remark}
                                                    </p>
                                                )}
                                            </div>

                                            <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-2 flex-shrink-0">
                                                {isPending && (
                                                    <>
                                                        <div className="flex gap-2">
                                                            <button
                                                                type="button"
                                                                disabled={busy}
                                                                onClick={() => handleApproveRequest(req)}
                                                                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold transition-colors disabled:opacity-50"
                                                            >
                                                                {busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={15} />}
                                                                Approve
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={busy}
                                                                onClick={() => handleRejectRequest(req)}
                                                                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 text-xs font-semibold transition-colors disabled:opacity-50"
                                                            >
                                                                <XCircle size={15} />
                                                                Reject
                                                            </button>
                                                        </div>
                                                    </>
                                                )}
                                                {isApproved && (
                                                    <button
                                                        type="button"
                                                        disabled={busy}
                                                        onClick={() => handleMarkCompleted(req)}
                                                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#F4F5EE] text-[#41431B] border border-[#D8DCC9] hover:bg-[#E7EBD9] text-xs font-semibold transition-colors disabled:opacity-50"
                                                    >
                                                        <CheckCheck size={15} />
                                                        Mark Completed
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {isPending && (
                                            <div className="mt-3 pt-3 border-t border-[#F0ECE0]">
                                                <input
                                                    type="text"
                                                    placeholder="Optional remark if rejecting this request…"
                                                    value={rejectionRemark[req.id] || ''}
                                                    onChange={(e) =>
                                                        setRejectionRemark((prev) => ({
                                                            ...prev,
                                                            [req.id]: e.target.value
                                                        }))
                                                    }
                                                    className="w-full bg-[#FAF8F2] border border-[#E5E2D6] rounded-xl px-3.5 py-2 text-xs text-[#2E3016] placeholder-[#9B9C8E] focus:outline-none focus:ring-2 focus:ring-amber-300 focus:bg-white"
                                                />
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {/* Tab Content: All Availability Slots */}
            {activeTab === 'slots' && (
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setSlotDateFilter('upcoming')}
                            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                                slotDateFilter === 'upcoming'
                                    ? 'bg-[#41431B] text-white border-[#41431B]'
                                    : 'bg-white text-[#5D5F4D] border-[#DFDCD0]'
                            }`}
                        >
                            Upcoming
                        </button>
                        <button
                            type="button"
                            onClick={() => setSlotDateFilter('all')}
                            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                                slotDateFilter === 'all'
                                    ? 'bg-[#41431B] text-white border-[#41431B]'
                                    : 'bg-white text-[#5D5F4D] border-[#DFDCD0]'
                            }`}
                        >
                            All Dates
                        </button>
                    </div>

                    {loadingSlots ? (
                        <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#787A6B]">
                            <Loader2 size={20} className="animate-spin text-[#6B7E52]" />
                            Loading slots…
                        </div>
                    ) : groupedSlots.length === 0 ? (
                        <div className="bg-[#FAF8F2] border border-dashed border-[#DCD7C7] rounded-2xl py-12 px-6 text-center">
                            <Clock size={28} className="mx-auto text-[#AEB784] mb-2" />
                            <p className="text-sm font-semibold text-[#4E503B]">No availability slots created yet</p>
                            <p className="text-xs text-[#787A6B] mt-1">
                                Use the form above to add single or recurring session times.
                            </p>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {groupedSlots.map(([dateKey, daySlots]) => (
                                <div
                                    key={dateKey}
                                    className="bg-white rounded-2xl border border-[#E6E2D3] overflow-hidden shadow-sm"
                                >
                                    <div className="bg-[#FAF8F2] border-b border-[#EAE6D8] px-5 py-3 flex items-center justify-between">
                                        <h5 className="font-bold text-sm text-[#2E3016]">
                                            {formatDisplayDate(dateKey)}
                                        </h5>
                                        <span className="text-xs font-medium text-[#787A6B]">
                                            {daySlots.length} slot{daySlots.length !== 1 ? 's' : ''}
                                        </span>
                                    </div>
                                    <div className="divide-y divide-[#F0ECE0]">
                                        {daySlots.map((slot) => {
                                            const rawStatus = getSlotStatus(slot);
                                            const isAvailable = rawStatus === 'available' && !slot.isBooked;
                                            const badge = isAvailable
                                                ? { label: 'Available', cls: 'bg-[#E9EFE1] text-[#3F5328] border-[#CFD7BC]' }
                                                : rawStatus === 'booked'
                                                    ? { label: 'Booked · Pending', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
                                                    : rawStatus === 'confirmed'
                                                        ? { label: 'Booked · Approved', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' }
                                                        : rawStatus === 'completed'
                                                            ? { label: 'Completed', cls: 'bg-stone-100 text-stone-700 border-stone-200' }
                                                            : { label: 'Rejected', cls: 'bg-red-50 text-red-700 border-red-200' };

                                            return (
                                                <div
                                                    key={slot.id}
                                                    className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-[#FCFBF7] transition-colors"
                                                >
                                                    <div className="flex flex-wrap items-center gap-3">
                                                        <span className="font-semibold text-sm text-[#2E3016] inline-flex items-center gap-1.5 min-w-[175px]">
                                                            <Clock size={14} className="text-[#6B7E52]" />
                                                            {formatTimeRange(getSlotStartTime(slot), getSlotEndTime(slot))}
                                                        </span>
                                                        <span className="text-xs text-[#888A78]">
                                                            {getSlotDuration(slot)} min
                                                        </span>
                                                        <span
                                                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${badge.cls}`}
                                                        >
                                                            {badge.label}
                                                        </span>
                                                        {slot.bookedBy && (
                                                            <span className="text-xs text-[#5D5F4D] inline-flex items-center gap-1">
                                                                <UserRound size={12} className="text-[#888A78]" />
                                                                {slot.bookedBy}
                                                            </span>
                                                        )}
                                                    </div>

                                                    <div>
                                                        {isAvailable ? (
                                                            <button
                                                                type="button"
                                                                disabled={actionId === slot.id}
                                                                onClick={() => handleRemoveSlot(slot)}
                                                                className="inline-flex items-center gap-1 text-xs font-medium text-red-500 hover:text-red-700 hover:bg-red-50 px-2.5 py-1.5 rounded-lg transition-colors disabled:opacity-50"
                                                                title="Remove unbooked slot"
                                                            >
                                                                <Trash2 size={14} />
                                                                Remove
                                                            </button>
                                                        ) : (
                                                            <span className="text-xs text-[#A6A79A] italic">
                                                                {formatTime12h(getSlotStartTime(slot))} reserved
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default SlotCalendar;
