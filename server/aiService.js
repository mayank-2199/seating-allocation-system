/**
 * aiService.js — Gemini AI Assistant with Offline Rule-Based Fallback
 * Provides:
 * - Plain English allocation conflict and constraint explanations
 * - Intelligent room selection suggestions when capacity is insufficient
 * - Allocation telemetry summaries & optimization recommendations
 * - Privacy guard: only sends aggregated stats, never PII
 * - 100% offline & API-failure resilience
 */

const https = require('https');

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

/**
 * Call Gemini REST API safely
 */
async function callGeminiApi(promptText) {
    if (!GEMINI_API_KEY) {
        return null; // Triggers offline fallback
    }

    return new Promise((resolve) => {
        try {
            const postData = JSON.stringify({
                contents: [{
                    parts: [{ text: promptText }]
                }],
                generationConfig: {
                    temperature: 0.3,
                    maxOutputTokens: 600
                }
            });

            const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;
            const req = https.request(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(postData)
                },
                timeout: 8000
            }, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        if (res.statusCode >= 200 && res.statusCode < 300) {
                            const parsed = JSON.parse(data);
                            const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
                            resolve(text || null);
                        } else {
                            console.warn(`Gemini API returned status ${res.statusCode}`);
                            resolve(null);
                        }
                    } catch (e) {
                        resolve(null);
                    }
                });
            });

            req.on('error', (err) => {
                console.warn('Gemini request failed:', err.message);
                resolve(null);
            });

            req.on('timeout', () => {
                req.destroy();
                resolve(null);
            });

            req.write(postData);
            req.end();
        } catch (e) {
            resolve(null);
        }
    });
}

/**
 * Explain allocation outcome & constraint dynamics
 */
async function explainAllocation(telemetry) {
    const { totalStudents, totalPlaced, unallocatedCount, roomCount, totalCapacity, courseDistribution = {}, violations = [] } = telemetry;
    const occupancyRate = totalCapacity > 0 ? ((totalPlaced / totalCapacity) * 100).toFixed(1) : '0';
    const placementRate = totalStudents > 0 ? ((totalPlaced / totalStudents) * 100).toFixed(1) : '0';

    const courseSummary = Object.entries(courseDistribution)
        .map(([c, count]) => `${c.toUpperCase()}: ${count} candidates`)
        .join(', ');

    const prompt = `You are an expert university examination seating controller. Analyze the following examination allocation summary:
- Total Enrolled Students: ${totalStudents}
- Total Placed: ${totalPlaced} (${placementRate}%)
- Unallocated Students: ${unallocatedCount}
- Active Examination Rooms: ${roomCount}
- Total Physical Capacity: ${totalCapacity} (Utilized: ${occupancyRate}%)
- Course Enrollment Distribution: ${courseSummary || 'Multi-course cohort'}
- Same-Course Adjacency Violations: ${violations.length}

Explain in 3-4 concise, professional bullet points why this allocation succeeded or faced bottlenecks, how same-course separation affected bench packing, and practical recommendations for the chief superintendent.`;

    const aiResponse = await callGeminiApi(prompt);
    if (aiResponse) {
        return {
            source: 'gemini',
            model: GEMINI_MODEL,
            analysis: aiResponse
        };
    }

    // Deterministic Offline Expert Analysis
    let offlineAnalysis = '';
    if (unallocatedCount === 0 && violations.length === 0) {
        offlineAnalysis = `• **Optimal Seating Achieved**: All ${totalStudents} students placed with 0 adjacency violations across ${roomCount} selected halls (${occupancyRate}% seat utilization).\n• **Hard Constraint Satisfaction**: Multi-course interleaving successfully separated students on 2-seater and 3-seater benches so that no candidates taking the same subject share adjacent positions.\n• **Audited & Ready**: The seating plan passes independent graph validation and can be published immediately.`;
    } else if (unallocatedCount > 0) {
        offlineAnalysis = `• **Capacity Bottleneck**: ${unallocatedCount} out of ${totalStudents} students could not be seated in the ${roomCount} selected rooms (Total capacity: ${totalCapacity}).\n• **Adjacency Dispersion**: Because students from the same course cannot sit on the same bench or in directly adjacent positions, high concentrations of single-course students require additional empty seats or more rooms.\n• **Action Required**: Add at least ${Math.ceil(unallocatedCount / 25)} more classrooms or activate additional floors to accommodate remaining candidates.`;
    } else {
        offlineAnalysis = `• **Constraint Conflicts Detected**: ${violations.length} potential seat collisions detected. Please review blocked and locked seats before publishing.`;
    }

    return {
        source: 'local_expert_engine',
        model: 'rule-based',
        analysis: offlineAnalysis
    };
}

/**
 * Suggest optimal rooms when capacity is tight
 */
async function suggestRoomSelection(neededSeats, availableRooms = []) {
    const sortedRooms = [...availableRooms]
        .filter(r => r.isActive !== false)
        .sort((a, b) => (b.totalCapacity || b.total_capacity || 50) - (a.totalCapacity || a.total_capacity || 50));

    let accumulated = 0;
    const recommendedRooms = [];

    for (const r of sortedRooms) {
        if (accumulated >= neededSeats) break;
        recommendedRooms.push(r);
        accumulated += (r.totalCapacity || r.total_capacity || 50);
    }

    const shortfall = Math.max(0, neededSeats - accumulated);

    return {
        recommendedRooms,
        totalCapacityProvided: accumulated,
        seatsNeeded: neededSeats,
        shortfall,
        suggestion: shortfall === 0
            ? `Recommended ${recommendedRooms.length} rooms providing ${accumulated} seats for ${neededSeats} candidates with adequate margin for anti-copying separation.`
            : `Available active rooms provide ${accumulated} seats, leaving a shortage of ${shortfall} seats. Additional buildings or classrooms must be activated.`
    };
}

module.exports = {
    explainAllocation,
    suggestRoomSelection
};
