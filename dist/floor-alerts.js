(function(root){'use strict';
function slots(day){const end=day===5||day===6?1340:1280,step=day>=1&&day<=4?90:60,result=[];for(let m=660;m<=end;m+=step)result.push(m);if(result.at(-1)!==end)result.push(end);return result;}
class FloorAlerts{
 // All Host alarm callbacks use this method. Only the separate TV display plays a chime.
 sound() {}
}
FloorAlerts.slots=slots;root.FloorAlerts=FloorAlerts;if(typeof module!=='undefined')module.exports={slots};
})(globalThis);
