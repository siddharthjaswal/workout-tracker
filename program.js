/* ---------- The program: sessions, exercises and their ladders ----------
   Each exercise: n name, m muscles in words, mus {group: 1 primary | .5 helper}, sr 'sets × reps', w weight per '2×'/'1×' dumbbell,
   hold, rest, v video, cue, steps[].
   steps[] is the ladder. Step 0 is where the plan starts; the app remembers which step you're on (synced as `steps`).
   A step can override sr / w / hold / rest / v, and `set` lists sets one by one when they differ: [weight, low reps, high reps].
   `ladder` shares one position between exercises that move up together.
   `from` (on step 0) ignores results logged before that date when deciding whether you've earned the next step. */
const V = {
  flatPress:['5Y3VZsLb1Ys','Jack Hanrahan Fitness'], row1:['gfUg6qWohTk','ATHLEAN-X'], pushup:['zF0jbubK_jU','BuiltLean'],
  curl:['XE_pHwbst04','Fit Father Project'], lateral:['ssAo_xwFt5c','Brendan Wong'],
  bss:['hiLF_pF3EJM','ATHLEAN-X'], frontSquat:['hZI8Yy5elZs','NASM'], rdl:['aa57T45iFSE','NASM'], hipThrust:['29OfN4ztW_g','J2FIT'],
  calf:['HvvqTpTongY','Live Lean TV'], calf1:['RodSTSylf94','Live Lean TV'], hollow:['HAfUt2Cco74','Zack Henderson'],
  ohp:['fuQpuu--bMI','That Fit Friend'], csRow:['llFTFDwmGcw','Colossus Fitness'], inclinePress:['awEEyL5zGvU','Colossus Fitness'],
  hammer:['G7hy-AxQwcQ','Colossus Fitness'], skull:['8ncEJDm7Cig','Lean Physique Lab'],
  slRdl:['Zfr6wizR8rs','Squat University'], revLunge:['u_zSfK5ZFU4','BuiltLean'], stepUp:['DxUNi119Qzs','PureGym'],
  slHip:['jIO6wGeBLHE','Musician Fitness Trainer'], thruster:['tJP-fwf5ASA','J2FIT'], sidePlank:['44ND4bOB-T0','NASM'],
  bandPulldown:['gebMl23Fw_4','Rehab My Patient'], bandFacePull:['Q77ORURfeYc','Caroline Juster'], bandPushdown:['HpcDEwCP_cg','Ambitious Athletics'],
};
/* Warm-ups are dynamic (moving), cool-downs are static holds, never the other way round. */
const WU_UPPER = [
  '<b>2 min</b> march on the spot or stairs, until you feel warm.',
  '<b>Arm circles</b> 10 forward, 10 back, small to big.',
  '<b>Shoulder rolls</b> 10 back, then <b>cat-cow</b> 8 slow reps on all fours.',
  '<b>Scapular push-ups</b> 10. Plank position, only the shoulder blades move.',
  '<b>Band pull-aparts</b> 15. Arms straight at chest height, pull the band to your chest. Hold it wider if it’s too stiff. Then <b>band pass-throughs</b> 8: wide grip, arms straight, over the head and back.',
  '<b>Feeder set</b>: exercise 1 with 2×5, 10 easy reps. Then start.',
];
const WU_LOWER = [
  '<b>2 min</b> march on the spot or stairs, until you feel warm.',
  '<b>Leg swings</b> 10 forward/back and 10 side to side, each leg, hand on the wall.',
  '<b>Hip circles</b> 8 each way, then <b>bodyweight squats</b> 15, slow.',
  '<b>Glute bridges</b> 10 with a 2s squeeze at the top.',
  '<b>Walking lunges</b> 6 per leg, bodyweight.',
  '<b>Feeder set</b>: exercise 1 with bodyweight, 8 easy reps. Then start.',
];
const CD_UPPER = [
  '<b>Doorway chest stretch</b>: forearm on the frame, step through. 30s each side.',
  '<b>Overhead tricep stretch</b>: elbow up, hand down the back, other hand pulls gently. 30s each arm.',
  '<b>Cross-body shoulder stretch</b>: arm across the chest. 30s each.',
  '<b>Lat stretch</b>: hold the bench or door frame, sit the hips back. 30s each side.',
  '<b>Forearm stretch</b>: arm straight, palm up, pull the fingers back. 20s each.',
  '<b>Child’s pose</b>: 45s, breathe out slowly.',
];
const CD_LOWER = [
  '<b>Kneeling hip flexor stretch</b>: back knee down, squeeze that glute, push hips forward. 30s each side.',
  '<b>Hamstring stretch</b>: heel on the bench, hinge forward with a flat back. 30s each.',
  '<b>Quad stretch</b>: standing, pull the heel to the glute, knees together. 30s each.',
  '<b>Figure-4 glute stretch</b>: lying, ankle on the opposite knee, pull the thigh in. 30s each.',
  '<b>Calf stretch</b>: hands on the wall, back heel down. 30s each.',
  '<b>Child’s pose</b>: 45s, breathe out slowly.',
];

/* Results before this date were on the old plan (fast reps, lighter start weights), so they never count towards the ladder. */
const PLAN_FROM = '2026-12-13';
const HALF = 'Lower all the way, come half up, go back down, then all the way up. That is one rep.';

/* Side raises, three times a week: one position on the ladder, 3 or 4 sets depending on the session. */
const lateralSteps = sets => {
  const at = heavy => Array.from({ length:sets }, (_, i) => i < heavy ? ['2×7.5', 8, 12] : ['2×5', 15, 20]);
  return [
    { k:'1 set at 7.5 kg', now:'Set 1 at 7.5 kg for 8 or more. The rest at 5 kg for 15 or more.', set:at(1) },
    { k:'2 sets at 7.5 kg', now:'Sets 1 and 2 at 7.5 kg, the rest at 5 kg for 15 or more.', set:at(2) },
    { k:'All at 7.5 kg', now:'Every set at 7.5 kg. Strict: no swing, stop at shoulder height.', w:'2×7.5', sr:`${sets} × 8-15` },
    { k:'10 kg partials', now:'10 kg, bottom half of the movement only.', w:'2×10', sr:`${sets} × 8-12` },
  ];
};
const pulldownSteps = [
  { k:'Further back', now:'Kneel further back than last time.' },
  { k:'2s squeeze', now:'Same distance. Hold 2s at the bottom with the shoulder blades down, then take 2 to 3s to let it back up.' },
  { k:'Single arm', now:'One arm at a time, 2s hold at the bottom. Kneel closer if you can’t get 10.', sr:'3 × 10-12 / arm' },
];

const DAYS = [
  { id:'upper-a', tag:'Upper A', title:'Chest, back, arms', time:'55 min', warm:WU_UPPER, cool:CD_UPPER, ex:[
    { n:'Flat dumbbell press', m:'Chest, triceps, front delts', mus:{ chest:1, triceps:.5, shoulders:.5 }, sr:'4 × 10-12', w:'2×10', rest:'75s', v:V.flatPress, steps:[
        { k:'Slow lowering', now:'3s down, 1s pause on the chest, press up at normal speed.' },
        { k:'Add the band', now:'Band behind your upper back, one end trapped under each hand on the handle. Still 3s down and a 1s pause. 8 to 10 reps is normal at first.', sr:'4 × 8-12' },
        { k:'1½ reps', now:HALF + ' Leave the band off.', sr:'4 × 8-12' },
        { k:'5 sets', now:'Same 1½ reps, one more set.', sr:'5 × 8-12' } ],
      cue:'Bench at 0°. Lower to the chest line with elbows about 45° from the torso, forearms vertical, press up and slightly in.' },
    { n:'Single-arm row', m:'Back, biceps', mus:{ back:1, biceps:.5 }, sr:'4 × 10-12 / arm', w:'1×10', hold:'one dumbbell, per arm', rest:'75s', v:V.row1, steps:[
        { k:'Squeeze and slow', now:'2s squeeze at the top, 3s down.' },
        { k:'Add the band', now:'Stand on one end of the band, loop the other over your working hand with the dumbbell. 2s squeeze, 3s down. Wrap the band once if it’s slack.', sr:'4 × 8-12 / arm' },
        { k:'5 sets', now:'Same with the band, one more set.', sr:'5 × 8-12 / arm' } ],
      cue:'Hand and knee on the flat bench, back flat. Pull the elbow past your torso, no twisting. Rest after both arms, not between them.' },
    { n:'Band lat pulldown', m:'Lats, upper back', mus:{ back:1, biceps:.5 }, sr:'3 × 12-15', w:'BAND', hold:'anchored high', rest:'45s', v:V.bandPulldown, steps:pulldownSteps,
      cue:'Band anchored high (door anchor over the top of a closed door, or a sturdy bar overhead). Kneel tall facing it, arms up. Pull your elbows down to your ribs, chest up, squeeze the shoulder blades down. No anchor yet? Do overhead pull-aparts: band overhead, arms straight, pull it apart and down behind your head to the upper back.' },
    { n:'Push-ups', m:'Chest, triceps, core', mus:{ chest:1, triceps:.5, core:.5 }, sr:'3 × max minus 2', lo:8, hi:20, w:'BW', rest:'90s', v:V.pushup, steps:[
        { k:'All 3 sets', now:'Get all 3 sets in. 8 to 10 each is fine after the slow presses.' },
        { k:'Feet on the bench', now:'Feet on the flat bench, body in one line.' },
        { k:'Slow lowering', now:'Feet on the bench, 3s down on every rep.' } ],
      cue:'Your chest is already tired from the press, so 10 here is normal. Do 3 sets even if the third is short. Hands under shoulders, elbows about 45°, body in one line, chest to a fist from the floor.' },
    { n:'Bicep curl', m:'Biceps', mus:{ biceps:1 }, sr:'3 × 8-15', w:'2×10', rest:'45s', v:V.curl, steps:[
        { k:'10 kg', now:'10 kg is new. Under 6 clean reps? Finish the sets at 7.5 kg.' },
        { k:'Add the band', now:'Stand on the middle of the band, feet hip-width, and hold each side together with a dumbbell.', sr:'3 × 8-12' },
        { k:'Incline curl', now:'Bench at 45°, lie back, arms hanging straight down. No band.', sr:'3 × 8-12' } ],
      cue:'Elbows pinned to your sides, no swing, lower all the way down.' },
    { n:'Band tricep pushdown', m:'Triceps', mus:{ triceps:1 }, ladder:'pushdown', sr:'3 × 12-15', w:'BAND', hold:'anchored high', rest:'45s', v:V.bandPushdown, steps:[
        { k:'Lower grip', now:'Hold the band lower than last time.' },
        { k:'2s squeeze', now:'Push to straight arms and hold 2s, then about 3s on the way up.' },
        { k:'Single arm', now:'One arm at a time, 2s hold at the bottom.', sr:'3 × 10-12 / arm' } ],
      cue:'Band anchored high (same spot as the lat pulldown), face the anchor. Elbows pinned to your sides, push down until the arms are straight, squeeze, then let it rise slowly to chest height. Elbows don’t drift forward.' },
    { n:'Lateral raise', m:'Side delts', mus:{ shoulders:1 }, ladder:'lateral', sr:'3 × 12-20', w:'2×5', rest:'45s', v:V.lateral, steps:lateralSteps(3),
      cue:'Lead with the elbows, stop at shoulder height, no shrug. Slight forward lean.' },
  ]},
  { id:'lower-a', tag:'Lower A', title:'Quads, hamstrings, glutes, calves', time:'55 min', warm:WU_LOWER, cool:CD_LOWER, ex:[
    { n:'Bulgarian split squat', m:'Quads, glutes', mus:{ quads:1, glutes:.5 }, sr:'4 × 8-10 / leg', w:'2×10', rest:'90s', v:V.bss, steps:[
        { k:'Slow lowering', now:'3s down, drive up at normal speed.', from:'2026-12-16' },
        { k:'2s pause', now:'3s down, then hold 2s at the bottom before you drive up.' },
        { k:'1½ reps', now:HALF, sr:'4 × 6-10 / leg' },
        { k:'5 sets', now:'Same 1½ reps, one more set.', sr:'5 × 6-10 / leg' } ],
      cue:'Rear foot on the flat bench, front shin roughly vertical, drop straight down, drive through the front heel. Rest after both legs.' },
    { n:'Front-rack squat', m:'Quads, glutes, core', mus:{ quads:1, glutes:.5, core:.5 }, sr:'3 × 12-15', w:'2×10', hold:'one on each shoulder', rest:'90s', v:V.frontSquat, steps:[
        { k:'2s pause', now:'2s pause at the bottom of every rep.', from:'2026-12-16' },
        { k:'Slow lowering', now:'3s down, then the 2s pause at the bottom.', sr:'3 × 10-15' },
        { k:'1½ reps', now:HALF, sr:'3 × 8-12' } ],
      cue:'Dumbbells resting on the shoulders, elbows up, chest tall, sit between the knees, heels down.' },
    { n:'Romanian deadlift', m:'Hamstrings, glutes', mus:{ hams:1, glutes:.5 }, sr:'4 × 10-12', w:'2×10', rest:'90s', v:V.rdl, steps:[
        { k:'Slow lowering', now:'3s down, stand up at normal speed.', from:'2026-12-16' },
        { k:'2s pause', now:'3s down, then hold the stretch for 2s.' },
        { k:'Staggered stance', now:'One foot half a step back on its toes, almost all the weight on the front leg.', sr:'4 × 8-12 / leg' } ],
      cue:'Hinge at the hips with a flat back and soft knees, dumbbells slide down the thighs, stop when the hamstrings pull.' },
    { n:'Hip thrust', m:'Glutes', mus:{ glutes:1, hams:.5 }, sr:'3 × 12-15', w:'2×10', hold:'one on each hip', rest:'60s', v:V.hipThrust, steps:[
        { k:'2s squeeze', now:'2s squeeze at the top of every rep.', from:'2026-12-16' },
        { k:'Add the band', now:'Band over the hips, ends hooked under the bench legs. Keep the 2s squeeze.', sr:'3 × 10-15' },
        { k:'Single leg', now:'One leg at a time with one 10 kg dumbbell on the working hip.', w:'1×10', hold:'on the hip', sr:'3 × 8-15 / leg' } ],
      cue:'Upper back on the flat bench, dumbbells on the hips, chin tucked, drive the heels, finish with ribs down and glutes squeezed.' },
    { n:'Calf raise', m:'Calves', mus:{ calves:1 }, sr:'3 × 15-20', w:'2×10', rest:'45s', v:V.calf, steps:[
        { k:'3 × 20', now:'Full stretch at the bottom. Aim for 3 × 20 at 10 kg.' },
        { k:'Single leg', v:V.calf1, now:'One leg at a time with one 10 kg dumbbell, other hand on the wall.', w:'1×10', hold:'same side as the working leg', sr:'3 × 10-20 / leg' },
        { k:'2s pause', v:V.calf1, now:'Single leg, hold the top for 2s.', w:'1×10', hold:'same side as the working leg', sr:'3 × 10-15 / leg' } ],
      cue:'Balls of the feet on a stair or a sturdy step, dumbbells at your sides. Full stretch at the bottom, pause at the top.' },
    { n:'Hollow hold', m:'Core', mus:{ core:1 }, sr:'3 × 20-40s', w:'BW', rest:'30s', v:V.hollow, steps:[
        { k:'Hold', now:'Start at 20s. Knees bent is fine if your lower back lifts.' },
        { k:'Lower legs', now:'Same hold with the legs closer to the floor. Lower back stays pressed down.' },
        { k:'Small rocks', now:'Hold the shape and rock gently, head to hips.', sr:'3 × 12-20' } ],
      cue:'On your back, lower back pressed into the floor. Lift the shoulders and straight legs a little, arms overhead. If the back arches, raise the legs.' },
    { n:'Lateral raise', m:'Side delts', mus:{ shoulders:1 }, ladder:'lateral', sr:'3 × 15-20', w:'2×5', rest:'45s', v:V.lateral, steps:lateralSteps(3),
      cue:'Lead with the elbows, stop at shoulder height, no shrug.' },
  ]},
  { id:'upper-b', tag:'Upper B', title:'Shoulders, back, arms', time:'55 min', warm:WU_UPPER, cool:CD_UPPER, ex:[
    { n:'Seated shoulder press', m:'Shoulders, triceps', mus:{ shoulders:1, triceps:.5 }, sr:'4 × 8-15', w:'2×10', rest:'75s', v:V.ohp, steps:[
        { k:'2 sets at 10 kg', now:'Sets 1 and 2 at 10 kg for 8 or more. Sets 3 and 4 at 7.5 kg for 12 to 15.', set:[['2×10', 8, 10], ['2×10', 8, 10], ['2×7.5', 12, 15], ['2×7.5', 12, 15]] },
        { k:'3 sets at 10 kg', now:'Three sets at 10 kg, the last at 7.5 kg.', set:[['2×10', 8, 10], ['2×10', 8, 10], ['2×10', 8, 10], ['2×7.5', 12, 15]] },
        { k:'All at 10 kg', now:'All four sets at 10 kg.', sr:'4 × 8-12' },
        { k:'2s pause', now:'2s pause at ear height before every press.', sr:'4 × 8-12' },
        { k:'Slow lowering', now:'3s down, 1s pause, press.', sr:'4 × 8-12' } ],
      cue:'Bench at 80°. Start at ear height, press up and slightly back, ribs down, no arching.' },
    { n:'Chest-supported row', m:'Upper back, lats, biceps', mus:{ back:1, biceps:.5, shoulders:.5 }, sr:'4 × 10-12', w:'2×10', rest:'75s', v:V.csRow, steps:[
        { k:'Squeeze and slow', now:'2s squeeze at the top, 3s down.' },
        { k:'1½ reps', now:'Pull to the top, lower halfway, pull back up, then all the way down. That is one rep.', sr:'4 × 8-12' },
        { k:'5 sets', now:'Same 1½ reps, one more set.', sr:'5 × 8-12' } ],
      cue:'Lie face down on the 30 to 45° bench, chest on the pad. Row the elbows back and squeeze the shoulder blades, don’t lift the chest off.' },
    { n:'Incline dumbbell press', m:'Upper chest, front delts', mus:{ chest:1, shoulders:.5, triceps:.5 }, sr:'3 × 10-12', w:'2×10', rest:'75s', v:V.inclinePress, steps:[
        { k:'Slow lowering', now:'3s down, 1s pause at the chest, press up at normal speed.' },
        { k:'Add the band', now:'Band behind your upper back, one end trapped under each hand. Still 3s down and a 1s pause.', sr:'3 × 8-12' },
        { k:'1½ reps', now:HALF + ' Leave the band off.', sr:'3 × 8-12' } ],
      cue:'Bench at 30°. Lower to the upper chest, control the descent.' },
    { n:'Lateral raise', m:'Side delts', mus:{ shoulders:1 }, ladder:'lateral', sr:'4 × 12-20', w:'2×5', rest:'45s', v:V.lateral, steps:lateralSteps(4),
      cue:'Lead with the elbows, stop at shoulder height, no shrug.' },
    { n:'Band face pull', m:'Rear delts, upper back', mus:{ shoulders:1, back:.5 }, sr:'3 × 15-20', w:'BAND', hold:'anchored at face height', rest:'45s', v:V.bandFacePull, steps:[
        { k:'3 × 20', now:'Same band position, aim for 3 × 20.' },
        { k:'Further back', now:'One step further from the anchor.' },
        { k:'2s hold', now:'Hold 2s with your fists beside your ears.', sr:'3 × 12-20' },
        { k:'4 sets', now:'Same 2s hold, one more set.', sr:'4 × 12-20' } ],
      cue:'Band anchored at face height (door anchor in the hinge side of a door that opens away from you, or a sturdy pole). Pull towards your forehead with elbows high and wide, finish with fists beside your ears, squeeze the shoulder blades. Slow on the way back.' },
    { n:'Hammer curl', m:'Biceps, forearms', mus:{ biceps:1, forearms:1 }, sr:'3 × 8-12', w:'2×10', rest:'45s', v:V.hammer, steps:[
        { k:'10 kg', now:'10 kg is new. Under 6 clean reps? Finish the sets at 7.5 kg.' },
        { k:'Slow lowering', now:'3s down on every rep.' },
        { k:'Add the band', now:'Stand on the middle of the band and hold each side together with a dumbbell.' } ],
      cue:'Palms facing each other, elbows still, no swing.' },
    { n:'Skull crusher', m:'Triceps', mus:{ triceps:1 }, sr:'3 × 12-15', w:'2×5', rest:'45s', v:V.skull, steps:[
        { k:'1 set at 7.5 kg', now:'Set 1 at 7.5 kg for 6 or more. Sets 2 and 3 at 5 kg for 12 to 15, 3s down.', set:[['2×7.5', 6, 10], ['2×5', 12, 15], ['2×5', 12, 15]] },
        { k:'2 sets at 7.5 kg', now:'Sets 1 and 2 at 7.5 kg. Set 3 at 5 kg, 3s down.', set:[['2×7.5', 6, 10], ['2×7.5', 6, 10], ['2×5', 12, 15]] },
        { k:'All at 7.5 kg', now:'Every set at 7.5 kg.', w:'2×7.5', sr:'3 × 8-12' },
        { k:'10 kg', now:'10 kg in each hand. Drop to 7.5 kg if the elbows flare.', w:'2×10', sr:'3 × 6-10' } ],
      cue:'Lying on the flat bench. Upper arms vertical and still, lower to the sides of the head, extend.' },
  ]},
  { id:'lower-b', tag:'Lower B', title:'Hinge, single-leg, conditioning', time:'50 min', warm:WU_LOWER, cool:CD_LOWER, ex:[
    { n:'Single-leg RDL', m:'Hamstrings, glutes, balance', mus:{ hams:1, glutes:.5 }, sr:'3 × 8-12 / leg', w:'2×7.5', rest:'75s', v:V.slRdl, steps:[
        { k:'7.5 kg', now:'7.5 kg in each hand is new. Balance first, then reps.' },
        { k:'10 kg', now:'10 kg in each hand.', w:'2×10' },
        { k:'Slow lowering', now:'10 kg, 3s down on every rep.', w:'2×10' } ],
      cue:'One dumbbell in each hand. Hinge, back leg long, hips square. Tap the back toes down if you wobble. Rest after both legs.' },
    { n:'Reverse lunge', m:'Quads, glutes', mus:{ quads:1, glutes:.5 }, sr:'3 × 10-12 / leg', w:'2×10', rest:'75s', v:V.revLunge, steps:[
        { k:'Slow lowering', now:'3s down, drive up at normal speed.' },
        { k:'2s pause', now:'3s down, hold 2s just above the floor, then drive up.', sr:'3 × 8-12 / leg' },
        { k:'1½ reps', now:HALF, sr:'3 × 6-10 / leg' } ],
      cue:'Step back, front shin vertical, back knee taps softly, drive through the front heel.' },
    { n:'Step-ups', m:'Quads, glutes', mus:{ quads:1, glutes:.5 }, sr:'3 × 10-12 / leg', w:'2×7.5', rest:'60s', v:V.stepUp, steps:[
        { k:'7.5 kg', now:'7.5 kg in each hand is the new weight.' },
        { k:'10 kg', now:'10 kg in each hand.', w:'2×10', sr:'3 × 8-12 / leg' },
        { k:'Slow lowering', now:'10 kg, 3s down on every rep.', w:'2×10', sr:'3 × 8-12 / leg' } ],
      cue:'Flat bench. Drive through the top heel, no push-off from the floor foot, lower slowly.' },
    { n:'Single-leg hip thrust', m:'Glutes', mus:{ glutes:1, hams:.5 }, sr:'3 × 10-15 / leg', w:'1×5', bw:true, hold:'on the hip', rest:'60s', v:V.slHip, steps:[
        { k:'5 kg', now:'5 kg on the hip is new. Bodyweight if it’s too much.' },
        { k:'7.5 kg', now:'7.5 kg on the working hip.', w:'1×7.5' },
        { k:'10 kg', now:'10 kg on the working hip.', w:'1×10' },
        { k:'2s squeeze', now:'10 kg, 2s squeeze at the top of every rep.', w:'1×10' } ],
      cue:'Upper back on the flat bench, one foot planted, other knee up. Ribs down, drive the heel, squeeze.' },
    { n:'Thrusters', m:'Legs, shoulders, conditioning', mus:{ quads:1, shoulders:.5, glutes:.5 }, sr:'3 × 10-15', w:'2×7.5', hold:'one on each shoulder', rest:'60s', v:V.thruster, steps:[
        { k:'7.5 kg', now:'Back up to 7.5 kg.' },
        { k:'10 kg', now:'10 kg on each shoulder.', w:'2×10', sr:'3 × 8-15' },
        { k:'Shorter rest', now:'10 kg, 45s rest.', w:'2×10', rest:'45s', sr:'3 × 8-15' } ],
      cue:'Dumbbells on the shoulders, squat, drive up and press overhead in one motion.' },
    { n:'Side plank', m:'Obliques, core', mus:{ core:1 }, sr:'3 × 30-45s / side', w:'BW', rest:'30s', v:V.sidePlank, steps:[
        { k:'Hold', now:'Start at 30s a side.' },
        { k:'Feet on the bench', now:'Same hold with your feet on the flat bench.', sr:'3 × 20-45s / side' },
        { k:'Hip dips', now:'Lower the hips to just above the floor and lift back up.', sr:'3 × 10-15 / side' } ],
      cue:'Elbow under the shoulder, hips high, body in one straight line.' },
    { n:'Bicep curl — finisher', m:'Biceps', mus:{ biceps:1 }, sr:'2 × 10-12', w:'2×7.5', rest:'30s', v:V.curl, steps:[
        { k:'Slow lowering', now:'3s down, no swing.' },
        { k:'10 kg', now:'10 kg in each hand, 3s down.', w:'2×10', sr:'2 × 8-12' } ],
      cue:'Strict, slow lowering.' },
    { n:'Band tricep pushdown — finisher', m:'Triceps', mus:{ triceps:1 }, ladder:'pushdown', sr:'2 × 15', w:'BAND', hold:'anchored high', rest:'30s', v:V.bandPushdown, steps:[
        { k:'Lower grip', now:'Same band position as Upper A.' },
        { k:'2s squeeze', now:'Push to straight arms and hold 2s, then about 3s on the way up.', sr:'2 × 12-15' },
        { k:'Single arm', now:'One arm at a time, 2s hold at the bottom.', sr:'2 × 10-12 / arm' } ],
      cue:'Elbows pinned to your sides, squeeze at the bottom, slow on the way up.' },
  ]},
];
const DAY_BY_ID = Object.fromEntries(DAYS.map(d => [d.id, d]));

/* Muscle groups → polygons on the body map (bodymap.js). */
const MUSCLES = {
  chest:['Chest', ['chest']], back:['Back', ['upper-back', 'trapezius', 'lower-back']], shoulders:['Shoulders', ['front-deltoids', 'back-deltoids']],
  biceps:['Biceps', ['biceps']], triceps:['Triceps', ['triceps']], forearms:['Forearms', ['forearm']], core:['Core', ['abs', 'obliques']],
  quads:['Quads', ['quadriceps']], hams:['Hamstrings', ['hamstring']], glutes:['Glutes', ['gluteal']], calves:['Calves', ['calves', 'left-soleus', 'right-soleus']],
};
